// @ts-check
/**
 * The board's figures for "what holds us back" (HEY-338): the slots in use, the runs by state, and the queued tickets by the one reason that holds each. PURE. No ticket key, title or other text is in them: the
 * only labels are `host`, `state`, `reason` and `name`: the middle two from the lists here, the last a lease's name cleaned of keys
 * (`budget-figures.ts`, HEY-496).
 */
import { isStepPaused } from "../board-view/steps/step-stack.ts";
import { isCiHeld } from "../ci-spend/hold.ts";
import { hasLoginHold } from "../claude-account/claude-login.ts";
import type { Sample } from "../failure-alerts/remote-write.types.ts";
import { liveRunCount } from "../queue/live-runs.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { isLive, isWriterLive } from "../queue/queue-entries-and-outcomes.ts";
import { runOf, slotsHeld } from "../queue/queue-transitions.ts";
import { isCyclePlanner } from "../queue/waits/queue-cycle.ts";
import { startReadHold } from "../queue/waits/start-reads.ts";
import { isAllowanceHolding } from "../queue-store/queue/allowance-hold.ts";
import { keptSlots } from "../queue-store/queue/held-back.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import { heldRepositoryOf } from "../repo-holds/holds.ts";
import { isHeldByWait } from "../stalls/detect.ts";
import type { TriageFigureReads, TriageOn } from "../triage/board/seen/seen.types.ts";
import { budgetSamples } from "./budget-figures.ts";
import type { FigureReads, MakeSample, NextPass, QueuedHold } from "./figures.types.ts";
import { bottleneck, countTicketWaits } from "./ticket-waits.ts";

export const RUN_STATES = ["working", "waiting", "reviewing"] as const;
export type RunState = (typeof RUN_STATES)[number];

/** The reasons a queued ticket does not start, in the order they are asked: a ticket has the first that applies. */
export const HOLD_REASONS = ["paused", "blocked", "other", "load", "memory", "disk", "slots", "ready"] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];

/** The ninth value of `reason`: 1 while no ticket is queued, else 0. */
export const NOTHING_QUEUED = "nothing_queued";

/** The figures of the board on `host` from `reads`, every state and reason included at zero, so a line falls to 0 rather than ending. PURE. */
export function boardFigures(host: string, reads: FigureReads): Sample[] {
  const sample = (name: string, value: number, labels: Readonly<Record<string, string>> = {}): Sample => ({ labels: { __name__: name, host, ...labels }, value });
  const { queue } = reads;
  const held = queuedHolds(reads);
  const teams = new Set(queue.entries.map((entry) => entry.ticket.key.split("-", 1)[0].toLowerCase()));
  return [
    sample("atomaut_slots_used", slotsHeld(queue)), sample("atomaut_slots_total", queue.max), ...runSamples(sample, reads), ...queueSamples(sample, held),
    ...budgetSamples(sample, { ...reads, teams }), ...waitSamples(sample, queue, held), sample("atomaut_bottleneck", bottleneck(held, reads.waits)),
  ];
}

/**
 * The figures of triage (HEY-675) of the board on `host`, from `held` and what is `seen`: how many `findings` are held and since when the oldest serious one (`seriousSince`), and, once a run is recorded, when the last one was and what it did. A run's counts are those of the last that has any, so a run that failed does
 * not read as one that found nothing. No title or key is in them. PURE.
 */
export function triageFigures(host: string, { held: { findings, seriousSince }, seen }: TriageFigureReads): Sample[] {
  const sample: MakeSample = (name, value, labels = {}) => ({ labels: { __name__: name, host, ...labels }, value });
  return [
    sample("atomaut_triage_held_findings", findings),
    ...(seriousSince === null ? [] : [sample("atomaut_triage_oldest_serious_at_seconds", seriousSince / 1000)]),
    ...(seen.state === "on" ? lastRunSamples(sample, seen) : []),
  ];
}

function lastRunSamples(sample: MakeSample, { last, good, forOwner }: TriageOn): Sample[] {
  if (last === null) return [];
  const counted = last.hasCounts ? last : good;
  const [filed, closed] = counted?.isActed === false ? ["would_file", "would_close"] : ["filed", "closed"];
  return [
    sample("atomaut_triage_last_run_at_seconds", last.at / 1000),
    ...(counted === null ? [] : [sample("atomaut_triage_notes", counted.filed, { result: filed }), sample("atomaut_triage_notes", counted.closed, { result: closed })]),
    sample("atomaut_triage_notes", forOwner.length, { result: "left_for_owner" }),
  ];
}

/** The tickets of `queue` that wait, by the `held` reasons of the queued ones, made with `sample`. PURE. */
function waitSamples(sample: MakeSample, queue: Queue, held: readonly QueuedHold[]): Sample[] {
  const blocked = held.filter(({ entry, reason }) => reason === "blocked" || isBlocked(entry, queue)).map(({ entry }) => entry);
  const { onTickets, outside } = countTicketWaits(queue, new Set(blocked));
  return [sample("atomaut_tickets_waiting_on_tickets", onTickets), sample("atomaut_tickets_waiting_outside", outside)];
}

/** The runs of each state in `reads`, made with `sample`. PURE. */
function runSamples(sample: MakeSample, reads: FigureReads): Sample[] {
  const states = runStates(reads);
  return RUN_STATES.map((state) => sample("atomaut_runs", states[state], { state }));
}

/** How many runs are in each state by `reads`. `working` and `waiting` add up to the live runs, which hold the slots; a reviewer holds none. PURE. */
function runStates(reads: FigureReads): Readonly<Record<RunState, number>> {
  const waiting = waitingRuns(reads.queue);
  return { working: liveRunCount(reads.queue) - waiting, waiting, reviewing: reads.reviewing };
}

/** Whether a queued or live `entry` sits on a question or in a declared wait. PURE. */
const isWaiting = (entry: Entry): boolean => entry.waiting === true || entry.working?.waiting === true;

/** How many live runs of `queue` wait: a run does when any of its members sits on a question or in a declared wait. PURE. */
function waitingRuns(queue: Queue): number {
  const entries = new Set(queue.entries.filter((entry) => isLive(entry) && isWaiting(entry)).map(runOf)).size;
  return entries + (queue.writers ?? []).filter((writer) => isWriterLive(writer) && writer.waiting !== undefined).length;
}

/** Each queued ticket of `reads` with the one reason that holds it. PURE. */
function queuedHolds(reads: FigureReads): QueuedHold[] {
  const pass = nextPass(reads);
  return reads.queue.entries.filter((entry) => entry.phase === "queued").map((entry) => ({ entry, reason: holdReasonOf(entry, reads, pass) }));
}

/** How many tickets are queued, and how many each reason of `held` holds, made with `sample`. PURE. */
function queueSamples(sample: MakeSample, held: readonly QueuedHold[]): Sample[] {
  const reasons = held.map(({ reason }) => reason);
  return [
    sample("atomaut_tickets_queued", held.length),
    ...HOLD_REASONS.map((reason) => sample("atomaut_tickets_held", reasons.filter((each) => each === reason).length, { reason })),
    sample("atomaut_tickets_held", held.length === 0 ? 1 : 0, { reason: NOTHING_QUEUED }),
  ];
}

/** The next pass over the `queue` of the reads at `now`, under `load` on `cores`, asked of the pool's own choice of starts, with what the last pass did not fit left out. PURE. */
function nextPass({ queue, load, cores, now }: FigureReads): NextPass {
  const starts = nextStarts(queue, { load, cores, now, fits: (entry) => entry.fitWait === undefined });
  const taken = slotsHeld(queue) + new Set(starts.map(runOf)).size + keptSlots(queue, now);
  return { starting: new Set(starts.map((entry) => entry.ticket.key)), isFull: taken >= queue.max };
}

/** The one reason the queued `entry` does not start by `reads` and the next `pass`, the first of {@link HOLD_REASONS} that applies. PURE. */
function holdReasonOf(entry: Entry, reads: FigureReads, pass: NextPass): HoldReason {
  const { queue } = reads;
  if (queue.paused) return "paused";
  if (isBlocked(entry, queue)) return "blocked";
  if (isHeldOtherwise(entry, reads)) return "other";
  return hostReason(entry, reads) ?? turnReason(entry, pass);
}

/** Why the `entry` that nothing else holds does or does not start in the `pass`: one passed over while a slot stays free waits on a queued ticket, by shared files or by priority. PURE. */
function turnReason(entry: Entry, pass: NextPass): HoldReason {
  if (pass.starting.has(entry.ticket.key)) return "ready";
  return pass.isFull ? "slots" : "blocked";
}

/** Whether another ticket holds the queued `entry` of `queue`: a blocker, shared files or a paused step below it. PURE. */
const isBlocked = (entry: Entry, queue: Queue): boolean => !isCyclePlanner(entry) && (isHeldByWait(entry, queue) || (entry.talk !== true && isStepPaused(entry)));

/** Whether something of the board's or the run's own, in `reads`, holds the queued `entry`, which is no other ticket and no figure of the host. PURE. */
function isHeldOtherwise(entry: Entry, reads: FigureReads): boolean {
  const { queue, now } = reads;
  const isUnread = !isCyclePlanner(entry) && (entry.pathsFailure !== undefined || startReadHold(entry, { now }) !== null);
  const boardShut = entry.talk !== true && (isAllowanceHolding(queue, now) || hasLoginHold(queue));
  return isUnread || boardShut || reads.isStartShut || entry.sessionWait !== undefined || isCiHeld(entry) || heldRepositoryOf(entry, queue) !== undefined;
}

/** What the host holds the queued `entry` back for: the load of `reads`, or what its last pass recorded that it did not fit, or null. A wait saved with no kind counts as `other`. PURE. */
function hostReason(entry: Entry, reads: FigureReads): HoldReason | null {
  if (reads.load > reads.cores) return "load";
  return entry.fitWait === undefined ? null : (entry.fitWait.on ?? "other");
}
