// @ts-check
/**
 * The board's idle fill (A11-559): once free slots have stayed free for more than 15 minutes with no queued run able to start, the board queues ready tickets from the tracker on the saved model and effort, within a daily cap.
 * The tracker is asked only then (`labelled`, one paged read), never on each sweep. Each run it queues is logged `queued by=board reason=idle-fill`, counted in the ledger (`ledger.ts`), and, at the cap, listed by
 * `needs_attention` as `idle-fill-cap`. A finding the filing pass parked (HEY-324) is left in the backlog. THE DECISIONS ARE `detect.ts`'s: this file reads the tracker and the queue, asks them, and acts.
 */
import type { BoardSignal } from "../board-signals/store.types.ts";
import { firstLine } from "../dependency-updates/context.ts";
import { takenState, isInWork } from "../ticket-picking/pick-taken.ts";
import { find } from "../queue/queue-entries-and-outcomes.ts";
import type { Blocker, Ticket } from "../ticket-source/source.ts";
import { chooseFill, IDLE_AFTER_MS, idleSlots, inFillOrder, isOpenBlocker, notReadyReason } from "./detect.ts";
import { queuedToday, withQueued } from "./ledger.ts";
import type { CappedRound, IdleFillDependencies, IdleFillSweep, Memory, Queuing, ReadRound, ReadyRead, Round, SignalsKept } from "./sweep.types.ts";
import type { Forget } from "../../lib/state-files/kept-writes.types.ts";
import type { QueuedOrigin } from "../queue/run-log.types.ts";
import { isLeftToAPerson } from "../queue/run-log.ts";

/** Who the board says queued a run the fill added. */
export const IDLE_FILL_ORIGIN: QueuedOrigin = { by: "board", reason: "idle-fill" };

/** The most ready tickets a cap signal names. */
const SIGNAL_KEYS = 5;

/** How long the fill leaves the tracker alone after a read that queued nothing, in ms: the sweep runs each minute, and the tracker is not asked as often. */
const READ_EVERY_MS = 5 * 60 * 1000;

/**
 * The sweep: call it on a cadence of about a minute; the feedback sweeps do not start it over itself. It never throws for a read that failed; it says why once and tries again at the next sweep, and a failed read does not count toward the cap.
 * @param dependencies what the sweep needs of the board
 */
export function idleFillSweep(dependencies: IdleFillDependencies): IdleFillSweep {
  const memory: Memory = { idleSince: null, readAt: null, capSince: null, written: undefined, said: new Set() };
  return async () => {
    try {
      await pass(dependencies, memory);
    } catch (error) {
      sayOnce(dependencies, memory, `idle fill: it could not run (${firstLine(error)}); it tries again at the next sweep`);
    }
  };
}

/**
 * One pass: the cap signal kept true, the time the slots have been idle kept, and, once they have been idle long enough, the fill.
 * @param dependencies what the sweep needs of the board
 * @param memory what the sweep remembers between passes
 */
async function pass(dependencies: IdleFillDependencies, memory: Memory): Promise<void> {
  const settings = dependencies.settings();
  const at = dependencies.now();
  if (!settings.enabled || queuedToday(dependencies.ledger.read(), at) < settings.perDay) clearSignal(dependencies, memory);
  const idle = settings.enabled && !dependencies.held() ? idleSlots({ queue: dependencies.store.get(), ...dependencies.host(), now: at }) : 0;
  remember(memory, { idleSince: idle === 0 ? null : memory.idleSince ?? at });
  if (memory.idleSince !== null && at - memory.idleSince > IDLE_AFTER_MS) await fill(dependencies, memory, { settings, at });
}

/**
 * The idle fill: read the ready tickets and place them, unless the tracker cannot be asked or was asked a moment ago.
 * @param dependencies what the sweep needs of the board
 * @param memory what the sweep remembers between passes
 * @param round the settings as the pass read them and the time it began
 */
async function fill(dependencies: IdleFillDependencies, memory: Memory, round: Round): Promise<void> {
  const label = dependencies.ticketLabel();
  if (label === null) return sayOnce(dependencies, memory, "idle fill: tickets.providers.tracker.ticketLabel is not set, so the board has no label to fill from");
  if (dependencies.source.labelled === undefined) return sayOnce(dependencies, memory, "idle fill: this tracker cannot list the tickets that carry a label (tracker contract 1.13), so the board fills no idle slot");
  if (memory.readAt !== null && round.at - memory.readAt < READ_EVERY_MS) return;
  const ready = await readyTickets(dependencies, { label, queue: dependencies.store.get() });
  remember(memory, { readAt: round.at });
  place(dependencies, memory, { ...round, ready });
}

/**
 * Take as many of the ready tickets as the free slots and the day's room allow, queue and count them, and keep the cap signal true. The queue is read again, since a person may have queued a ticket while the tracker was read.
 * @param dependencies what the sweep needs of the board
 * @param memory what the sweep remembers between passes
 * @param round the settings, the time, and the ready tickets
 */
function place(dependencies: IdleFillDependencies, memory: Memory, round: ReadRound): void {
  const queue = dependencies.store.get();
  const free = idleSlots({ queue, ...dependencies.host(), now: dependencies.now() });
  if (free === 0 || dependencies.held()) return;
  const open = round.ready.filter((ticket) => find(queue, ticket.key) === undefined);
  const before = queuedToday(dependencies.ledger.read(), round.at);
  const room = Math.min(free, Math.max(0, round.settings.perDay - before));
  const chosen = chooseFill({ ready: open, room, queue, clones: dependencies.clones(), choice: dependencies.runChoice(), now: round.at });
  if (chosen.length > 0) queueAll(dependencies, { chosen, before, perDay: round.settings.perDay, at: round.at });
  keepCapSignal(dependencies, memory, { ...round, used: before + chosen.length, waiting: open.filter((ticket) => !chosen.includes(ticket)) });
  if (chosen.length > 0) remember(memory, { idleSince: null });
}

/**
 * Count the tickets in the ledger, then queue them on the saved choice, plan first where they have no plan, as the page's Queue does, mark each run as the board's, and say so. The count comes first, so a ledger that cannot be written
 * queues nothing, where a count that failed after the queuing would let the next pass queue past the cap.
 * @param dependencies what the sweep needs of the board
 * @param queuing the tickets chosen, how many were queued before them today, the cap, and the time
 */
function queueAll(dependencies: IdleFillDependencies, queuing: Queuing): void {
  const choice = dependencies.runChoice();
  dependencies.ledger.write(withQueued(dependencies.ledger.read(), { keys: queuing.chosen.map(({ key }) => key), now: queuing.at }));
  dependencies.queueTickets(queuing.chosen, choice, { plan: true, origin: IDLE_FILL_ORIGIN });
  for (const [index, ticket] of queuing.chosen.entries()) {
    dependencies.log(`${ticket.key}: queued by=${IDLE_FILL_ORIGIN.by} reason=${IDLE_FILL_ORIGIN.reason} on ${choice.model} at ${choice.effort} (priority ${ticket.priority}, ${queuing.before + index + 1} of ${queuing.perDay} today)`);
  }
}

/**
 * The tickets the fill may queue, in the order it takes them: those the tracker lists with the label that are ready by their own text ({@link notReadyReason}), not on the queue, not handed to a person by their last run, with no open blocker,
 * and not held by another instance. THROWS when the tracker cannot be asked, which fills nothing this pass.
 * @param dependencies what the sweep needs of the board
 * @param read the instance's ticket label and the queue the tickets would join
 */
async function readyTickets(dependencies: IdleFillDependencies, read: ReadyRead): Promise<Ticket[]> {
  const listed = (await dependencies.source.labelled?.(read.label)) ?? [];
  const parked = dependencies.parked();
  const own = listed.filter((ticket) => !parked.has(ticket.key) && notReadyReason(ticket, read.label) === null && find(read.queue, ticket.key) === undefined && !isLeftToAPerson(read.queue, ticket.key));
  const keys = own.map(({ key }) => key);
  const blockers: ReadonlyMap<string, readonly Blocker[]> = dependencies.source.blockers === undefined || keys.length === 0 ? new Map() : await dependencies.source.blockers(keys);
  const unblocked = own.filter((ticket) => !(blockers.get(ticket.key) ?? []).some(isOpenBlocker));
  return inFillOrder(await notTaken(dependencies, unblocked));
}

/**
 * The tickets another instance does not hold: one in a taken state whose latest claim names another instance is left out. A claim that cannot be read THROWS, and fills nothing.
 * @param dependencies what the sweep needs of the board
 * @param tickets the tickets to check
 */
async function notTaken(dependencies: IdleFillDependencies, tickets: readonly Ticket[]): Promise<Ticket[]> {
  const inProgress = tickets.filter((ticket) => isInWork(ticket, dependencies.takenStates));
  const claims = dependencies.source.claims === undefined || inProgress.length === 0 ? new Map<string, string>() : await dependencies.source.claims(inProgress.map(({ key }) => key));
  return tickets.filter((ticket) => takenState(ticket, { takenStates: dependencies.takenStates, claimant: claims.get(ticket.key), self: dependencies.claimant() }) === null);
}

/**
 * The cap signal for the ready tickets that wait at the cap: written while any does, and cleared when none does. Nothing below the cap.
 * @param dependencies what the sweep needs of the board
 * @param memory what the sweep remembers between passes
 * @param round the settings, the time, how many the fill has queued today, and the ready tickets left waiting
 */
function keepCapSignal(dependencies: IdleFillDependencies, memory: Memory, round: CappedRound): void {
  if (round.used < round.settings.perDay) return;
  if (round.waiting.length > 0) holdSignal(dependencies, memory, round);
  else clearSignal(dependencies, memory);
}

/**
 * Write the cap signal naming the ready tickets that wait, unless it is the one already written.
 * @param dependencies what the sweep needs of the board
 * @param memory what the sweep remembers between passes
 * @param round the settings, the time, how many the fill has queued today, and the ready tickets left waiting
 */
function holdSignal(dependencies: IdleFillDependencies, memory: Memory, round: CappedRound): void {
  remember(memory, { capSince: memory.capSince ?? round.at });
  const named = round.waiting.slice(0, SIGNAL_KEYS).map(({ key }) => key).join(", ");
  const count = round.waiting.length;
  const reason = `Idle fill reached its cap of ${round.settings.perDay} runs today (UTC); ${count} ready ticket${count === 1 ? " waits" : "s wait"}: ${named}`;
  write(dependencies, memory, [{ kind: "idle-fill-cap", key: null, since: memory.capSince ?? round.at, reason, act: `queue(keys: [${named}]) to queue them yourself, or raise tickets.idleFill.perDay` }]);
}

/**
 * Write no idle fill signal, unless none is the one already written.
 * @param dependencies what the sweep needs of the board
 * @param memory what the sweep remembers between passes
 */
function clearSignal(dependencies: IdleFillDependencies, memory: Memory): void {
  remember(memory, { capSince: null });
  write(dependencies, memory, []);
}

/**
 * Replace the idle fill's signals with `signals` when they are not the ones last written.
 * @param dependencies what the sweep needs of the board
 * @param memory what the sweep remembers between passes
 * @param signals the signals the idle fill holds now
 */
function write(dependencies: IdleFillDependencies, memory: Memory, signals: readonly BoardSignal[]): void {
  const json = JSON.stringify(signals);
  if (memory.written === json) return;
  const kept = dependencies.signals(signals);
  const before = memory.written;
  remember(memory, { written: json });
  void rememberIfLost(kept, () => remember(memory, { written: before }));
}

async function rememberIfLost(kept: SignalsKept, forget: Forget): Promise<void> {
  try {
    await kept;
  } catch {
    forget();
  }
}

/**
 * Say `line` once for as long as the board runs: a failure that lasts is not repeated at each sweep.
 * @param dependencies what the sweep needs of the board
 * @param memory what the sweep remembers between passes
 * @param line what to say
 */
function sayOnce(dependencies: IdleFillDependencies, memory: Memory, line: string): void {
  if (memory.said.has(line)) return;
  memory.said.add(line);
  dependencies.log(line);
}

/**
 * Keep `changes` in what the sweep remembers.
 * @param memory what the sweep remembers between passes
 * @param changes the fields that change, with their new values
 */
function remember(memory: Memory, changes: Partial<Memory>): void {
  Object.assign(memory, changes);
}
