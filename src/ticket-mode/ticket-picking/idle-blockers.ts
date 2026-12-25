// @ts-check
import { idleBlockerOf, idleBlockers, STARTED } from "../board-view/idle-blocker.ts";
import type { IdleBlocker } from "../board-view/idle-blocker.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { firstLine } from "../dependency-updates/context.ts";
import { takenState } from "./pick-taken.ts";
import type { Queue, RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import type { Ticket, TicketSource } from "../ticket-source/source.ts";

/** What the sweep needs of the board: the tracker's reads and its completion, the queue and its one add, the saved choice, and who this instance is. */
export type IdleBlockerDeps = Readonly<{
  source: Pick<TicketSource, "read" | "complete" | "claims" | "stateTypes">;
  store: Readonly<{ get: () => Queue }>;
  /** The board's one queue add (`POST /api/queue` uses it). */
  queueTickets: (tickets: readonly Ticket[], choice: RunChoice, options: { plan: boolean }) => void;
  /** The saved choice, read fresh: the model and effort a queued ticket runs with. */
  runChoice: () => RunChoice;
  /** The states `tickets.providers.tracker.takenStates` names, and this instance's own claimant name: what tells a ticket another instance holds. */
  takenStates: readonly string[];
  claimant: () => string;
  log: (line: string) => void;
}>;

/**
 * The sweep: call it on the feedback cadence. It never throws for a read that failed; it says why and tries again next tick.
 * @param deps the board's tracker reads, queue, saved choice and log, as {@link IdleBlockerDeps} names them
 */
export function idleBlockerSweep(deps: IdleBlockerDeps): () => Promise<void> {
  const sayOnce = sayOnceOf(deps);
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    await sweepTickets(deps, sayOnce).finally(() => {
      running = false;
    });
  };
}

/**
 * The board's logger, which writes each line only the first time it is given.
 * @param deps the board's log, as {@link IdleBlockerDeps} names it
 */
function sayOnceOf(deps: IdleBlockerDeps): (line: string) => void {
  const said = new Set<string>();
  return (line) => {
    if (!said.has(line)) {
      said.add(line);
      deps.log(line);
    }
  };
}

async function sweepTickets(deps: IdleBlockerDeps, sayOnce: (line: string) => void): Promise<void> {
  for (const idle of idleBlockers(deps.store.get().entries)) await act(deps, idle, sayOnce);
}

/**
 * Do what the decision says of one ticket, if it still says it once the tracker has answered: a run queued meanwhile leaves the ticket alone.
 * @param deps the board's tracker reads, queue, saved choice and log, as {@link IdleBlockerDeps} names them
 * @param idle the ticket's blocker decision, as {@link idleBlockers} gives it
 * @param sayOnce the logger that writes a line only the first time it is given
 */
async function act(deps: IdleBlockerDeps, idle: IdleBlocker, sayOnce: (line: string) => void): Promise<void> {
  try {
    if (idle.action === "complete") await completeIdle(deps, idle);
    else if (idle.action === "queue") await queueIdle(deps, idle, sayOnce);
  } catch (err) {
    sayOnce(`${idle.key}: it has no run and blocks ${idle.blocks.join(", ")}, but the board could not ${idle.action} it (${firstLine(err)}); it tries again at the next sweep`);
  }
}

/**
 * Complete the ticket, with a comment that names the pull requests and the tickets it was holding back. A tracker that cannot complete a ticket leaves it to a person, and says so.
 * @param deps the board's tracker reads, queue, saved choice and log, as {@link IdleBlockerDeps} names them
 * @param idle the ticket's blocker decision, as {@link idleBlockers} gives it
 */
async function completeIdle(deps: IdleBlockerDeps, idle: IdleBlocker): Promise<void> {
  const { complete } = deps.source;
  if (complete === undefined) throw new Error("this tracker cannot complete a ticket");
  if (deps.source.stateTypes !== undefined && (await deps.source.stateTypes([idle.key])).get(idle.key) !== STARTED) return;
  if (idleBlockerOf(idle.key, deps.store.get().entries)?.action !== "complete") return;
  const note = await complete(idle.key, `${idle.merged.map(pullLabel).join(", ")} merged, one of them closing ${idle.key}, but the tracker had not completed it and the board had no run for it, so the ticket board completed it. It was holding back ${idle.blocks.join(", ")}.`);
  deps.log(`${idle.key}: all ${idle.pulls} of its pull requests merged and it had no run, so the board completed it; it was holding back ${idle.blocks.join(", ")}${note === null ? "" : ` (${note})`}`);
}

/**
 * Whether the newest event of `key`'s run in its log in `queue` is a person's Dismiss: a person queuing it again writes a newer `queued` event, so a ticket queued after a dismissal reads false (HEY-158). An event of a ticket process is not
 * the run's: the board stops a dismissed ticket's processes after the dismissal, and logs it (HEY-261). PURE.
 */
export const dismissedLast = (queue: Queue, key: string): boolean => logOf(queue, key).findLast(({ kind }) => kind !== "ticket-process")?.kind === "dismissed";

/**
 * Queue the ticket on the saved choice, unless the tracker has moved it on, its latest claim is not this instance's, or a person dismissed its run. It is queued with no plan run first, because the ticket was started and has merged work, and a ticket with no plan is not planned on a dependent's account.
 * A ticket with no claim was moved to In Progress by hand or had its run dismissed, and a person is on it; another instance's claim is that instance's. The ticket and its claim are read again just before the board acts, so a ticket a person has moved on since the blockers were read is left alone.
 * @param deps the board's tracker reads, queue, saved choice and log, as {@link IdleBlockerDeps} names them
 * @param idle the ticket's blocker decision, as {@link idleBlockers} gives it
 * @param sayOnce the logger that writes a line only the first time it is given
 */
async function queueIdle(deps: IdleBlockerDeps, idle: IdleBlocker, sayOnce: (line: string) => void): Promise<void> {
  const ticket = await deps.source.read(idle.key);
  if (ticket === null) throw new Error("the tracker has no such ticket");
  if (ticket.statusType !== STARTED) return;
  const claimant = await claimantOf(deps, idle.key);
  const reason = leftAloneReason({ deps, idle, ticket, claimant });
  if (reason !== null) {
    sayOnce(reason);
    return;
  }
  queueOnSavedChoice(deps, idle, ticket);
}

async function claimantOf(deps: IdleBlockerDeps, key: string): Promise<string | undefined> {
  return deps.source.claims === undefined ? undefined : (await deps.source.claims([key])).get(key);
}

function queueOnSavedChoice(deps: IdleBlockerDeps, idle: IdleBlocker, ticket: Ticket): void {
  if (idleBlockerOf(idle.key, deps.store.get().entries)?.action !== "queue") return;
  const choice = deps.runChoice();
  deps.queueTickets([ticket], choice, { plan: false });
  deps.log(`${idle.key}: it has open work and no run and blocks ${idle.blocks.join(", ")}, so the board queued it on ${choice.model} at ${choice.effort}`);
}

/**
 * Why the board leaves the ticket alone, as the line that says so, or null when nothing holds it back. PURE over the reads it is given.
 * @param reads the reads the decision is made on
 * @param reads.deps the board's tracker reads, queue, saved choice and log, as {@link IdleBlockerDeps} names them
 * @param reads.idle the ticket's blocker decision, as {@link idleBlockers} gives it
 * @param reads.ticket the ticket as the tracker answered now
 * @param reads.claimant the name its latest claim has, or undefined when it has none
 */
function leftAloneReason({ deps, idle, ticket, claimant }: Readonly<{ deps: IdleBlockerDeps; idle: IdleBlocker; ticket: Ticket; claimant: string | undefined }>): string | null {
  const taken = takenState(ticket, { takenStates: deps.takenStates, claimant, self: deps.claimant() });
  if (taken !== null) return `${idle.key}: it has no run here and blocks ${idle.blocks.join(", ")}, but ${claimant} claimed it and it is ${taken}, so another instance holds it and the board leaves it`;
  if (claimant === undefined) return `${idle.key}: it has no run here and blocks ${idle.blocks.join(", ")}, but no instance claimed it (it was moved to ${ticket.status} by hand, or its run was dismissed), so the board leaves it to a person`;
  if (dismissedLast(deps.store.get(), idle.key)) return `${idle.key}: it has no run here and blocks ${idle.blocks.join(", ")}, but a person dismissed its run, so the board leaves it to a person`;
  return null;
}
