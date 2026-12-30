// @ts-check
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { idleBlockerOf, idleBlockers, STARTED } from "../board-view/waits/idle-blocker.ts";
import type { IdleBlocker } from "../board-view/waits/idle-blocker.types.ts";
import { firstLine } from "../dependency-updates/context.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import type { IdleBlockerDependencies, IdleSweep, LeftAloneInput, SayOnce, SweepTask } from "./idle-blockers.types.ts";
import { takenState } from "./pick-taken.ts";

/**
 * The sweep: call it on the feedback cadence. It never throws for a read that failed; it says why and tries again next tick.
 * @param dependencies the board's tracker reads, queue, saved choice and log, as {@link IdleBlockerDependencies} names them
 */
export function idleBlockerSweep(dependencies: IdleBlockerDependencies): IdleSweep {
  const sayOnce = sayOnceOf(dependencies);
  return withoutOverlap(() => sweepTickets(dependencies, sayOnce));
}

/**
 * Wraps `sweep` so that a call made while the sweep before it still runs does nothing.
 * @param sweep the sweep to run
 */
function withoutOverlap(sweep: SweepTask): IdleSweep {
  let isRunning = false;
  const runSweep = async (): Promise<void> => {
    try {
      isRunning = true;
      await sweep();
    } finally {
      isRunning = false;
    }
  };
  return () => (isRunning ? Promise.resolve() : runSweep());
}

/**
 * The board's logger, which writes each line only the first time it is given.
 * @param dependencies the board's log, as {@link IdleBlockerDependencies} names it
 */
function sayOnceOf(dependencies: IdleBlockerDependencies): SayOnce {
  const said = new Set<string>();
  return (line) => {
    if (said.has(line)) {
      return;
    }

    said.add(line);
    dependencies.log(line);
  };
}

async function sweepTickets(dependencies: IdleBlockerDependencies, sayOnce: SayOnce): Promise<void> {
  for (const idle of idleBlockers(dependencies.store.get().entries)) await act(dependencies, idle, sayOnce);
}

/**
 * Do what the decision says of one ticket, if it still says it once the tracker has answered: a run queued meanwhile leaves the ticket alone.
 * @param dependencies the board's tracker reads, queue, saved choice and log, as {@link IdleBlockerDependencies} names them
 * @param idle the ticket's blocker decision, as {@link idleBlockers} gives it
 * @param sayOnce the logger that writes a line only the first time it is given
 */
async function act(dependencies: IdleBlockerDependencies, idle: IdleBlocker, sayOnce: SayOnce): Promise<void> {
  try {
    if (idle.action === "complete") await completeIdle(dependencies, idle);
    else if (idle.action === "queue") await queueIdle(dependencies, idle, sayOnce);
  } catch (error) {
    sayOnce(`${idle.key}: it has no run and blocks ${idle.blocks.join(", ")}, but the board could not ${idle.action} it (${firstLine(error)}); it tries again at the next sweep`);
  }
}

/**
 * Complete the ticket, with a comment that names the pull requests and the tickets it was holding back. A tracker that cannot complete a ticket leaves it to a person, and says so.
 * @param dependencies the board's tracker reads, queue, saved choice and log, as {@link IdleBlockerDependencies} names them
 * @param idle the ticket's blocker decision, as {@link idleBlockers} gives it
 */
async function completeIdle(dependencies: IdleBlockerDependencies, idle: IdleBlocker): Promise<void> {
  const { complete } = dependencies.source;
  if (complete === undefined) throw new Error("this tracker cannot complete a ticket");
  if (dependencies.source.stateTypes !== undefined) {
    const states = await dependencies.source.stateTypes([idle.key]);
    if (states.get(idle.key) !== STARTED) return;
  }
  if (idleBlockerOf(idle.key, dependencies.store.get().entries)?.action !== "complete") return;
  const note = await complete(idle.key, `${idle.merged.map(pullLabel).join(", ")} merged, one of them closing ${idle.key}, but the tracker had not completed it and the board had no run for it, so the ticket board completed it. It was holding back ${idle.blocks.join(", ")}.`);
  dependencies.log(`${idle.key}: all ${idle.pulls} of its pull requests merged and it had no run, so the board completed it; it was holding back ${idle.blocks.join(", ")}${note === null ? "" : ` (${note})`}`);
}

/**
 * Whether the newest event of `key`'s run in its log in `queue` is a person's Dismiss: a person queuing it again writes a newer `queued` event, so a ticket queued after a dismissal reads false (HEY-158). An event of a ticket process is not
 * the run's: the board stops a dismissed ticket's processes after the dismissal, and logs it (HEY-261). PURE.
 */
export const isDismissedLast = (queue: Queue, key: string): boolean => logOf(queue, key).findLast(({ kind }) => kind !== "ticket-process")?.kind === "dismissed";

/**
 * Queue the ticket on the saved choice, unless the tracker has moved it on, its latest claim is not this instance's, or a person dismissed its run. It is queued with no plan run first, because the ticket was started and has merged work, and a ticket with no plan is not planned on a dependent's account.
 * A ticket with no claim was moved to In Progress by hand or had its run dismissed, and a person is on it; another instance's claim is that instance's. The ticket and its claim are read again just before the board acts, so a ticket a person has moved on since the blockers were read is left alone.
 * @param dependencies the board's tracker reads, queue, saved choice and log, as {@link IdleBlockerDependencies} names them
 * @param idle the ticket's blocker decision, as {@link idleBlockers} gives it
 * @param sayOnce the logger that writes a line only the first time it is given
 */
async function queueIdle(dependencies: IdleBlockerDependencies, idle: IdleBlocker, sayOnce: SayOnce): Promise<void> {
  const ticket = await dependencies.source.read(idle.key);
  if (ticket === null) throw new Error("the tracker has no such ticket");
  if (ticket.statusType !== STARTED) return;
  const claimant = await claimantOf(dependencies, idle.key);
  const reason = leftAloneReason({ deps: dependencies, idle, ticket, claimant });
  if (reason !== null) {
    sayOnce(reason);
    return;
  }
  queueOnSavedChoice(dependencies, idle, ticket);
}

async function claimantOf(dependencies: IdleBlockerDependencies, key: string): Promise<string | undefined> {
  if (dependencies.source.claims === undefined) return undefined;
  const claims = await dependencies.source.claims([key]);
  return claims.get(key);
}

function queueOnSavedChoice(dependencies: IdleBlockerDependencies, idle: IdleBlocker, ticket: Ticket): void {
  if (idleBlockerOf(idle.key, dependencies.store.get().entries)?.action !== "queue") return;
  const choice = dependencies.runChoice();
  dependencies.queueTickets([ticket], choice, { plan: false });
  dependencies.log(`${idle.key}: it has open work and no run and blocks ${idle.blocks.join(", ")}, so the board queued it on ${choice.model} at ${choice.effort}`);
}

/**
 * Why the board leaves the ticket alone, as the line that says so, or null when nothing holds it back. PURE over the reads it is given.
 * @param reads the reads the decision is made on
 * @param reads.deps the board's tracker reads, queue, saved choice and log, as {@link IdleBlockerDependencies} names them
 * @param reads.idle the ticket's blocker decision, as {@link idleBlockers} gives it
 * @param reads.ticket the ticket as the tracker answered now
 * @param reads.claimant the name its latest claim has, or undefined when it has none
 */
function leftAloneReason({ deps: dependencies, idle, ticket, claimant }: LeftAloneInput): string | null {
  const taken = takenState(ticket, { takenStates: dependencies.takenStates, claimant, self: dependencies.claimant() });
  if (taken !== null) return `${idle.key}: it has no run here and blocks ${idle.blocks.join(", ")}, but ${claimant} claimed it and it is ${taken}, so another instance holds it and the board leaves it`;
  if (claimant === undefined) return `${idle.key}: it has no run here and blocks ${idle.blocks.join(", ")}, but no instance claimed it (it was moved to ${ticket.status} by hand, or its run was dismissed), so the board leaves it to a person`;
  if (isDismissedLast(dependencies.store.get(), idle.key)) return `${idle.key}: it has no run here and blocks ${idle.blocks.join(", ")}, but a person dismissed its run, so the board leaves it to a person`;
  return null;
}
