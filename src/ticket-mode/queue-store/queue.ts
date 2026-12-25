// @ts-check
/**
 * The person chooses every entry: nothing is added by a filter or label, an entry exists only because someone selected the ticket on the board (or named it to `ticket:serve`'s API).
 * Which repositories a ticket is worked in is the worker's call, recorded here as the worker makes its worktrees.
 * Every transition is a pure function of the queue that returns a new one, so the board, the pool and the tests share one set of rules.
 * The server is the queue's only writer.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { overlapWait } from "../board-view/overlap-hold.ts";
import { reservedBy } from "../board-view/overlap-reserve.ts";
import { overlapRecordOf, overlapStackOf } from "../board-view/overlap-stack.ts";
import { waitsOn } from "../board-view/pull-status-and-notes.ts";
import { keysWithStackAbove } from "../board-view/stack-wait.ts";
import { MAX_WRITER_RUNS, replace, type Entry, type Queue, type WriterPhase, type WriterRun, type WriterTicket } from "../queue/queue-entries-and-outcomes.ts";
import { placementOf } from "../run-filing/writer-placement.ts";
import { notQueued } from "../queue/queue-after-writing.ts";
import type { AfterWriting } from "../queue/queue-after-writing.types.ts";
import { isCheckRun } from "../after-merge/verify.ts";
import { isCiHeld } from "../ci-spend/hold.ts";
import { isPathsUnread, startReadHold } from "../queue/start-reads.ts";
import { logOf } from "../queue/run-log.ts";
import { awaitsReadsAfterPlanning } from "../start-order/kept-slot.ts";
import { approvedRoundsAhead, inStartOrder, isApprovedRound } from "../start-order/order.ts";
import { afterPriority, hasPriority, isSelfQueuedFinding } from "../self-queued/after-priority.ts";
import { heldRepoOf } from "../repo-holds/holds.ts";
import { isCyclePlanner } from "../queue/queue-cycle.ts";
import { stepPaused } from "../queue/queue-stacked-step.ts";
import { runOf, slotsHeld } from "../queue/queue-transitions.ts";
import type { ToolPin } from "../queue/queue-pins.types.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { loginHolds } from "../claude-account/claude-login.ts";

/**
 * Record that the board completed the ticket of the finished run `key`, so it is not completed again.
 * @param queue the board's queue of runs
 * @param key the key of the finished run whose ticket the board completed
 */
export const recordClosedByBoard = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => ({ ...entry, closedByBoard: true }));

/**
 * The queued entries to start now, in queue order: none while the queue is paused, the host is loaded past its cores (`wake.ts`'s `hostLoadRefusal` rule, where
 * exactly equal does not refuse), and otherwise as many as the free slots allow. An entry still waiting on a blocker, or on a path another run holds
 * ({@link overlapWait}), or is held back by the reservation of an older run that has waited on overlap for long ({@link reservedBy}, A11-556), is passed over, and holds no slot. So is one whose plan could not be downloaded (`pathsFailure`): it takes no slot another
 * run could use (A11-125). And so is a review round or talk session that a working agent's session holds back (`sessionWait`, A11-154). A batch is one run, so its tickets take one slot between them, live or starting.
 * An entry this call starts holds its paths against the entries after it, as a live run would, so overlapping runs never start in the same pass: the later one waits for the first to push a branch, and is stacked on it in a later pass.
 * OVERLAP MEANS STACK, NOT WAIT (A11-374): a queued run that overlaps a run it can stack on is not passed over. It is returned with the run it stacks on as its `overlapStack`, and starts on that run's branch.
 * A run whose blockers or plan paths are not known holds back like the rest, and takes no slot (A11-364), but for a Decisions round, which needs no blockers read (HEY-135): `startReadHold` says which (never read; or read longer ago than `BLOCKERS_MAX_AGE_MS` before `now`), so a run left unread never
 * takes a slot from one that can start. So is every run but a talk session while the Claude allowance is spent until a reset still ahead of `now` ({@link allowanceHolds}, A11-434), or while the host's Claude login is expired ({@link loginHolds}, HEY-120). The pool gives `now`; without it nothing about what was read is judged, and a run is held back for the other reasons alone.
 * A STEP STACKED ON THE OPEN PULL REQUEST OF THE STEP BELOW IT IS PAUSED while that pull request reads changes requested at its head (A11-557, {@link stepPaused}): it, and the next round of a run that has started, is passed over and holds no slot, until the head no longer reads so. A talk session is a person's, and is not held. A worker already running is not stopped.
 * A RUN THAT DOES NOT FIT THE HOST IS PASSED OVER (HEY-143): `fits`, asked once for a run that everything else lets start, says so. It takes no slot and holds no path, so a smaller run behind it may start.
 * THE FREE SLOTS GO BY PRIORITY (HEY-276): the runs are offered them in the order of {@link inStartOrder}, and an urgent run that has just been planned keeps its planner's slot until its first reads end ({@link keepsSlot}).
 * A FINDING THE BOARD QUEUED STARTS AFTER EVERY RUN WITH A PRIORITY (HEY-324, `self-queued/after-priority.ts`), and not while one of those waits only for its first reads.
 * A STACK IS A PRIORITY WITHIN ONE LEVEL (A11-370): a queued run whose pull request has another stacked on it ({@link keysWithStackAbove}) starts before the other queued runs of its level and model, since that run is waiting for it.
 * The chosen runs come back in queue order, since the caller starts a batch under its first member, and that is the queue's order, not the start order.
 * @param queue the board's queue of runs
 * @param given the host's load and cores, the pool's clock when it gives one, and whether a run fits the host
 * @param given.load the host's load
 * @param given.cores the host's number of cores
 * @param given.now the pool's clock, when it gives one
 * @param given.fits whether a run fits the host, asked once for a run that everything else lets start
 */
export function nextStarts(queue: Queue, given: { load: number; cores: number; now?: number; fits?: (entry: Entry) => boolean }): Entry[] {
  const { load, cores, now, fits = () => true } = given;
  if (queue.paused || load > cores) return [];
  const { walked, kept, stacks } = walkStarts(queue, { free: queue.max - slotsHeld(queue), now, fits });
  const started = new Set(walked.filter((entry) => !kept.has(entry)));
  return queue.entries.filter((entry) => started.has(entry)).map((entry) => (stacks.has(entry.ticket.key) ? { ...entry, overlapStack: stacks.get(entry.ticket.key) } : entry));
}

/** What a walk of the start order is given: how many slots it may fill, the pool's clock, and whether a run fits the host. */
type WalkReading = Readonly<{ free: number; now?: number; fits: (entry: Entry) => boolean }>;

/** What a walk came to: the runs that take a slot, in start order, those that only `kept` one, the queued runs nothing holds for a reason of their own (`ready`), the tickets with a run `stacked` on them, and the overlap stack of each run that starts on one, by key. */
type StartWalk = Readonly<{ walked: readonly Entry[]; kept: ReadonlySet<Entry>; ready: ReadonlySet<Entry>; stacked: ReadonlySet<string>; stacks: ReadonlyMap<string, Entry["overlapStack"]> }>;

/**
 * Offer the free slots of `reading` to the queued runs of `queue` in start order (HEY-276, `start-order/order.ts`), as {@link nextStarts} says which may take one. An urgent run that has just been planned takes its slot in its turn and is
 * `kept`, not started ({@link keepsSlot}), so no run after it in the order has that slot. PURE.
 */
export function walkStarts(queue: Queue, reading: WalkReading): StartWalk {
  const { now } = reading;
  const kept = new Set(queue.entries.filter((entry) => keepsSlot(entry, queue, now)));
  const ready = new Set(queue.entries.filter((entry) => startable(entry, queue, now)));
  const offering = { queue, now, kept, ready };
  const ordered = afterPriority(inStartOrder(queue.entries, { now, ready }), queue);
  const { walked, stacks } = offerSlots(withApprovedRoundsAhead(offering, ordered), offering, reading);
  return { walked, kept, ready, stacked: keysWithStackAbove(queue.entries), stacks };
}

/** What slots are offered from: the queue, the clock, and which queued runs `kept` a slot or are `ready`, as {@link walkStarts} says. */
type Offering = Readonly<{ queue: Queue; now?: number; kept: ReadonlySet<Entry>; ready: ReadonlySet<Entry> }>;

/**
 * `ordered`, offered from `offering`, with the approved rounds moved ahead of the new tickets of their priority that could start (`approvedRoundsAhead`, HEY-325). Which could is asked with no limit on slots, of the runs the host was not last found unable to take: `fits` keeps
 * what it admits, so it is asked only of the order slots are offered in. PURE.
 */
function withApprovedRoundsAhead(offering: Offering, ordered: readonly Entry[]): readonly Entry[] {
  if (!ordered.some(isApprovedRound)) return ordered;
  const { walked } = offerSlots(ordered, offering, { free: Number.POSITIVE_INFINITY, fits: (entry) => entry.fitWait === undefined });
  return approvedRoundsAhead(ordered, new Set(walked));
}

/** Offer the `free` slots to the runs of `ordered` in turn, from `queue` at `now`: those `ready` that take one or have one `kept` and `fits` the host, and the overlap stack of each that starts on one. */
function offerSlots(ordered: readonly Entry[], { queue, now, kept, ready }: Offering, { free, fits }: WalkReading): Pick<StartWalk, "walked" | "stacks"> {
  const offer: Offer = { queue, now, kept, ready, free, fits, runs: new Set<string>(), unfit: new Set<string>(), walked: [], stacks: new Map<string, Entry["overlapStack"]>(), awaited: queue.entries.some((entry) => awaitsOnlyReads(entry, queue, now)) };
  for (const entry of ordered) {
    if (hasSlot(offer, entry) && keptOrMayStart(offer, entry)) takeSlot(offer, entry);
  }
  return { walked: offer.walked, stacks: offer.stacks };
}

type Offer = Readonly<{ queue: Queue; now?: number; free: number; fits: (entry: Entry) => boolean; kept: ReadonlySet<Entry>; ready: ReadonlySet<Entry>; awaited: boolean;
  runs: Set<string>; unfit: Set<string>; walked: Entry[]; stacks: Map<string, Entry["overlapStack"]> }>;

function hasSlot(offer: Offer, entry: Entry): boolean {
  return offer.runs.has(runOf(entry)) || offer.runs.size < offer.free;
}

function keptOrMayStart(offer: Offer, entry: Entry): boolean {
  return offer.kept.has(entry) || mayStart(offer, entry);
}

function takeSlot(offer: Offer, entry: Entry): void {
  offer.walked.push(entry);
  offer.runs.add(runOf(entry));
}

function mayStart(offer: Offer, entry: Entry): boolean {
  const waitsForPriority = offer.awaited && isSelfQueuedFinding(entry, offer.queue);
  if (!offer.ready.has(entry) || waitsForPriority) return false;
  const holders = [...offer.queue.entries, ...offer.walked.filter((taken) => !offer.kept.has(taken)).map(asStarting)];
  if (overlapWait(entry, holders) !== null || reservedBy(entry, holders) !== null) return false;
  if (!offer.runs.has(runOf(entry)) && heldAsUnfit(entry, offer.unfit, offer.fits)) return false;
  recordStackOf(offer, entry, holders);
  return true;
}

function recordStackOf(offer: Offer, entry: Entry, holders: Entry[]): void {
  const stack = overlapStackOf(entry, holders);
  if (stack !== null) offer.stacks.set(entry.ticket.key, overlapRecordOf(stack));
}

/** Whether the queued run `entry` of `queue` has a priority and waits at `now` for nothing but the board's own reads of its blockers and plan, none of which has failed. PURE. */
const awaitsOnlyReads = (entry: Entry, queue: Queue, now: number | undefined): boolean =>
  now !== undefined && entry.phase === "queued" && hasPriority(entry) && startReadHold(entry, { now }) !== null && entry.blockersFailure === undefined && entry.pathsFailure === undefined
  && entry.fitWait === undefined && !heldByWhatIsKnown(entry, queue) && !stepPaused(entry) && !boardHoldsStarts(queue, now) && isClearOfOverlap(entry, queue);

/** Whether no other run's paths hold the queued `entry` of `queue`, as far as is known: a run whose paths are unread claims its whole repository, so none is asked. PURE. */
const isClearOfOverlap = (entry: Entry, queue: Queue): boolean => {
  if (isPathsUnread(entry)) return true;
  return overlapWait(entry, queue.entries) === null && reservedBy(entry, queue.entries) === null;
};

/** How many slots of `queue` are kept at `now` for urgent runs that have just been planned (HEY-276): none while it is paused, when plans are not read and a keep would last as long as the pause. PURE. */
export const keptSlots = (queue: Queue, now: number): number => (queue.paused ? 0 : queue.entries.filter((entry) => keepsSlot(entry, queue, now)).length);

/**
 * Whether the queued run `entry` of `queue` keeps, at `now`, the slot its planner held until its first reads end ({@link awaitsReadsAfterPlanning}): nothing else that is known holds it. Overlap is asked only once its plan's paths are read, since a run whose paths are unread
 * claims its whole repository. Without a clock no read is waited for, so none is kept. PURE.
 */
const keepsSlot = (entry: Entry, queue: Queue, now: number | undefined): boolean =>
  now !== undefined && awaitsReadsAfterPlanning(entry, logOf(queue, entry.ticket.key)) && !heldByWhatIsKnown(entry, queue) && !stepPaused(entry) && !boardHoldsStarts(queue, now)
  && isClearOfOverlap(entry, queue);

/** Whether the run of `entry` does not fit the host. A batch is one run: once `fits` refuses a member, the run is kept in `unfit` and none of it starts. */
function heldAsUnfit(entry: Entry, unfit: Set<string>, fits: (entry: Entry) => boolean): boolean {
  if (!unfit.has(runOf(entry)) && fits(entry)) return false;
  unfit.add(runOf(entry));
  return true;
}

/**
 * Whether a queued entry is held back for a reason of its own: its blockers or plan are not known (A11-364), its plan could not be downloaded, a session holds it, a blocker has not let go, the board holds it for its ticket's CI spend (A11-261), or the repository it works in is held (HEY-109). PURE.
 * @param entry the queued run
 * @param queue the board's queue of runs
 * @param now the pool's clock, when it gives one
 */
const isHeldBack = (entry: Entry, queue: Queue, now?: number): boolean =>
  !isCyclePlanner(entry) && heldForItsOwnReasons(entry, queue, now);

/**
 * Whether a queued entry is held back for its own reasons ({@link isHeldBack}). The planner's round for a wait cycle (A11-497) has none: it is there because the run it replaced waits on its blockers, and it plans, so it needs neither its blockers nor its plan read. PURE.
 * @param entry the queued run
 * @param queue the board's queue of runs
 * @param now the pool's clock, when it gives one
 */
const heldForItsOwnReasons = (entry: Entry, queue: Queue, now?: number): boolean =>
  entry.pathsFailure !== undefined || (now !== undefined && startReadHold(entry, { now }) !== null) || heldByWhatIsKnown(entry, queue);

/** Whether something already known holds the queued `entry` of `queue`, whatever is still to be read: a session, its ticket's CI spend, a blocker that has not let go, or its held repository. PURE. */
const heldByWhatIsKnown = (entry: Entry, queue: Queue): boolean =>
  entry.sessionWait !== undefined || isCiHeld(entry) || waitsOn(entry, queue.entries).length > 0 || heldRepoOf(entry, queue) !== undefined;

/** Whether the spent Claude allowance (A11-434) or the host's expired Claude login (HEY-120) holds every start of `queue` at `now` but a talk session's. PURE. */
const boardHoldsStarts = (queue: Queue, now: number | undefined): boolean => allowanceHolds(queue, now) || loginHolds(queue);

/**
 * Whether a queued entry may start on what holds it alone: nothing holds it back, and neither the spent Claude allowance (A11-434) nor the host's expired Claude login (HEY-120) holds it. A talk session is a person at the run's terminal, who
 * can see the limit and act on it, so the allowance holds every start but that one. PURE.
 * @param entry the queued run
 * @param queue the board's queue of runs
 * @param now the pool's clock, when it gives one
 */
const startable = (entry: Entry, queue: Queue, now: number | undefined): boolean =>
  entry.phase === "queued" && (entry.talk === true || !stepPaused(entry)) && !isHeldBack(entry, queue, now) && (entry.talk === true || !boardHoldsStarts(queue, now));

/**
 * The entry as it is once a start is recorded: starting, so it holds what a live run holds.
 * @param entry the queued run
 */
const asStarting = (entry: Entry): Entry => ({ ...entry, phase: "starting" });

/** A queue as a board saved it: an older one's writer runs may hold fields this board no longer writes. */
export type SavedQueue = Partial<Omit<Queue, "writers">> & Readonly<{ writers?: readonly LegacyRun[] }>;

/** The queue in the one file at `path`, or an empty one with `max` when there is no file yet. A board's own state is in its database: `queue-store/read.ts` reads either. */
export function loadQueue(path: string, max: number): Queue {
  return existsSync(path) ? queueAsRead(JSON.parse(readFileSync(path, "utf8")) as SavedQueue, max) : emptyQueue(max);
}

/** `records`, or undefined when it holds none: by-ticket records that are empty say what absent ones do. PURE. */
const unlessEmpty = <T extends object>(records: T | undefined): T | undefined => (Object.keys(records ?? {}).length === 0 ? undefined : records);

/** The queue `saved` holds, as this board reads it: with `max` workers when it names none, and paused when it does not say. PURE. */
export function queueAsRead(saved: SavedQueue, max: number): Queue {
  const { runLog, ciSpend, ciBudget, interventions, allowance, claudeLogin, repoHolds, repoMoves } = saved;
  const kept = { runLog: unlessEmpty(runLog), ciSpend: unlessEmpty(ciSpend), ciBudget, interventions, allowance, claudeLogin, repoHolds, repoMoves, publish: saved.publish, writers: saved.writers?.map(writerAsRead) };
  const present = Object.fromEntries(Object.entries(kept).filter(([, value]) => value !== undefined && value !== null));
  return { entries: saved.entries ?? [], max: saved.max ?? max, paused: saved.paused ?? true, ...present };
}

export function emptyQueue(max: number): Queue {
  return { entries: [], max, paused: true };
}

/** Write `queue` whole as the one file at `path`, the form an older release reads: beside it, then renamed over it. The board itself saves through `queue-store/files.ts`. */
export function saveQueue(path: string, queue: Queue): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.next`;
  writeFileSync(next, `${JSON.stringify(queue)}\n`);
  renameSync(next, path);
}

/**
 * Change the writer run `id`, if there is one.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 * @param change the change to make to the run
 */
const replaceWriter = (queue: Queue, id: string, change: (run: WriterRun) => WriterRun): Queue =>
  ({ ...queue, writers: (queue.writers ?? []).map((run) => (run.id === id ? change(run) : run)) });

const findWriter = (queue: Queue, id: string): WriterRun | undefined => (queue.writers ?? []).find((run) => run.id === id);

/**
 * The run without its wait: the agent it waited on has ended, or has its answer. PURE.
 * @param given the writer run, with its wait
 * @param given.waiting the wait the run is left without
 */
const notWaiting = ({ waiting: _answered, ...run }: WriterRun): WriterRun => run;

/** The failure an older board's review left, which this board no longer offers: the request is failed, and nothing is created from its drafts. */
export const LEGACY_REVIEW_FAILURE = "this request was left for review by an older board, and the review screen is gone: dismiss it and ask again";
/** The failure of a run an older board was making tickets for: this board files none from drafts, so the tracker is checked before the request is asked again. */
export const LEGACY_CREATING_FAILURE = "the board no longer makes tickets from drafts: check the tracker before you ask again";

/** A draft as an older board wrote it: only the fields this reading needs, with the statuses an older board had. */
type LegacyDraft = Readonly<{ file: string; status: "creating" | "created" | "failed" | "pending" | "discarded";
  created?: Readonly<{ key: string; url: string; inPick?: boolean }> }>;

/** A writer run as an older board wrote it: a grill run may be `waiting` on its question, and its drafts may be for review or being made. */
type LegacyRun = Omit<WriterRun, "tickets" | "phase" | "placement"> & Readonly<{ phase: WriterPhase | "waiting" | "creating"; tickets?: readonly WriterTicket[]; placement?: WriterRun["placement"];
  drafts?: readonly LegacyDraft[]; rejected?: readonly unknown[] }>;

/**
 * A writer run as this board reads it (A11-135). The tickets an older board made from its drafts are kept, as made. A run with a draft an older board left
 * for review is failed, so no ticket is made from it. A run an older board was making tickets for is failed too, saying to check the tracker. A grill
 * run `waiting` on its question is running again: its agent is still in its terminal, and its clock starts again, since the grill limit counts from the
 * resume. PURE.
 * @param run the writer run as an older board or this one wrote it
 */
export function writerAsRead(run: LegacyRun): WriterRun {
  const { drafts = [], tickets: filed = [], placement = placementOf(run.form), ...others } = withoutKeys(run, "rejected");
  const rest = { ...others, placement };
  const tickets = ticketsAsRead(filed, drafts);
  if (drafts.some(({ status }) => status === "pending" || status === "discarded")) {
    return { ...rest, phase: "finished", tickets, failure: LEGACY_REVIEW_FAILURE, finishedAt: run.finishedAt ?? run.queuedAt };
  }
  if (run.phase === "creating") return { ...rest, phase: "finished", tickets, ...creatingFailure(drafts), finishedAt: run.finishedAt ?? run.queuedAt };
  if (run.phase === "waiting") return { ...rest, phase: "running", tickets, startedAt: undefined };
  return { ...rest, phase: run.phase, tickets };
}

function ticketsAsRead(filed: readonly WriterTicket[], drafts: readonly LegacyDraft[]): WriterTicket[] {
  return [...filed, ...drafts.flatMap(({ status, created }) => (status === "created" && created !== undefined
    ? [{ key: created.key, url: created.url, inPick: created.inPick !== false }] : []))];
}

function creatingFailure(drafts: readonly LegacyDraft[]) {
  return drafts.some(({ status }) => status !== "created") ? { failure: LEGACY_CREATING_FAILURE } : {};
}

/**
 * Add a new-ticket request, queued, with the model and effort it runs on. At most {@link MAX_WRITER_RUNS} are unfinished at once: a fourth is refused,
 * naming why, so a person clears one first. The board's own After-merge check runs are not new-ticket requests: they neither count toward the cap nor are held by it. PURE.
 * @param queue the board's queue of runs
 * @param request the new-ticket request to queue
 * @param now the time it is queued
 */
export function queueWriter(queue: Queue, request: Pick<WriterRun, "id" | "request" | "mode" | "placement" | "form" | "model" | "effort"> & Partial<Pick<WriterRun, "ticket" | "startedFrom" | "team" | "checks" | "queueAfter" | "retryOf" | "agent" | "capFree">>, now: number): Queue {
  const open = (queue.writers ?? []).filter((run) => run.phase !== "finished" && !isCheckRun(run.mode)).length;
  if (!isCheckRun(request.mode) && open >= MAX_WRITER_RUNS) throw new Error(`${MAX_WRITER_RUNS} new-ticket requests are unfinished already: finish or stop one before you add another`);
  const run: WriterRun = { ...request, phase: "queued", queuedAt: now, tickets: [] };
  return { ...queue, writers: [...(queue.writers ?? []), run] };
}

/**
 * The writer run that starts now: the first queued one, when a worker slot is free. A person's request waits for no Pause: they just asked for it. The board's own check runs (A11-302) and its retries of a failed request (A11-494) do wait for it. A check run or a retry also waits while the allowance is spent or the Claude login has expired.
 * @param queue the board's queue of runs
 * @param now the pool's clock, when it gives one
 */
export function writerToStart(queue: Queue, now?: number): WriterRun | undefined {
  if (slotsHeld(queue) >= queue.max) return undefined;
  return (queue.writers ?? []).find((run) => run.phase === "queued" && !((queue.paused || allowanceHolds(queue, now) || loginHolds(queue)) && (isCheckRun(run.mode) || run.retryOf !== undefined)));
}

/**
 * How long after the reset a message names the board still treats the allowance as spent: the reset is named to the minute, and a run started or told to carry on a moment early is refused
 * again with the same words, which then name the next day's reset (A11-434).
 */
export const ALLOWANCE_GRACE_MS = 2 * 60_000;

/** Whether the allowance is still spent at `now` on a hold that names the reset `until`: until {@link ALLOWANCE_GRACE_MS} after it. PURE. */
export const stillSpent = (until: number, now: number): boolean => now < until + ALLOWANCE_GRACE_MS;

/**
 * Whether the spent Claude allowance holds starts at `now` (A11-434): the board saw a run refused with a reset still ahead. Without `now` it holds nothing, as a caller with no clock judges
 * nothing by time. PURE.
 * @param queue the board's queue of runs
 * @param now the pool's clock, when it gives one
 */
export const allowanceHolds = (queue: Queue, now?: number): boolean => now !== undefined && queue.allowance !== undefined && stillSpent(queue.allowance.until, now);

/**
 * The queue with no hold on starts: a run held on the allowance answered again, so the allowance is back before its reset (credits, or an early reset). PURE.
 * @param queue the board's queue of runs
 */
export const releaseStarts = (queue: Queue): Queue => {
  if (queue.allowance === undefined) return queue;
  return withoutKeys(queue, "allowance");
};

/**
 * The queue with the allowance seen spent until `spent.until`, unless it already holds starts as long or longer: one run's earlier reset never shortens another's. PURE.
 * @param queue the board's queue of runs
 * @param spent the allowance's message text and the time it is spent until
 */
export const holdStarts = (queue: Queue, spent: Readonly<{ text: string; until: number }>): Queue =>
  queue.allowance !== undefined && queue.allowance.until >= spent.until ? queue : { ...queue, allowance: { text: spent.text, until: spent.until } };

export const markWriterStarting = (queue: Queue, id: string, now: number): Queue =>
  replaceWriter(queue, id, (run) => ({ ...run, phase: "starting", startedAt: now }));

/**
 * The copy of atomaut a new-ticket run is started with (A11-169), recorded as `recordToolPin` records a ticket run's.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 * @param pin the copy of atomaut the run starts with
 */
export const recordWriterPin = (queue: Queue, id: string, pin: ToolPin): Queue =>
  replaceWriter(queue, id, (run) => ({ ...run, toolRoot: pin.toolRoot, ...(pin.toolVersion === undefined ? {} : { toolVersion: pin.toolVersion }) }));

export const markWriterRunning = (queue: Queue, id: string, given: { workspace: string; pane: string }): Queue =>
  replaceWriter(queue, id, (run) => ({ ...run, phase: "running", workspace: given.workspace, pane: given.pane }));

/**
 * The agent was seen working: a quick run is under way, so one that then goes idle with no outcome has stopped.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 */
export const observeWriter = (queue: Queue, id: string): Queue =>
  replaceWriter(queue, id, (run) => (run.seenWorking === true ? run : { ...run, seenWorking: true }));

/**
 * A grill run's agent has ended its turn with no outcome, so it waits for the person to answer in its terminal, with `question` as the question. A
 * run already waiting keeps its question and its time: the same question is no change, so the file is not rewritten each pass. PURE.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 * @param given the question the agent asks the person, and the pool's clock
 * @param given.question the question the agent asks the person
 * @param given.now the pool's clock
 */
export const writerWaiting = (queue: Queue, id: string, given: { question: string; now: number }): Queue => {
  const { question, now } = given;
  return replaceWriter(queue, id, (run) => (run.waiting?.question === question ? run : { ...run, waiting: { question, since: now } }));
};

/**
 * The person answered a grill run's question and its agent works again: the run is no longer waiting, and its working clock starts again, so the grill
 * limit counts from the answer. A run that is not waiting is unchanged. PURE.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 * @param now the pool's clock
 */
export const writerResumed = (queue: Queue, id: string, now: number): Queue =>
  replaceWriter(queue, id, (run) => (run.waiting === undefined ? run : { ...notWaiting(run), startedAt: now }));

/**
 * The writer run ended (A11-135): it finished, with the tickets it created, shown as links, and why it failed when it did. A ticket made before a failure
 * stays made and is shown with it. A run that asked for its tickets to be queued records how that went (A11-420). PURE.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 * @param given the tickets the run made, why it failed when it did, how its tickets were queued, and the pool's clock
 * @param given.ended the tickets the run made, why it failed when it did, and how its tickets were queued
 * @param given.now the pool's clock
 */
export function writerEnded(queue: Queue, id: string, given: { ended: Readonly<{ tickets: readonly WriterTicket[]; failure?: string; afterWriting?: AfterWriting }>; now: number }): Queue {
  const { ended, now } = given;
  return replaceWriter(queue, id, (run) => ({ ...notWaiting(run), phase: "finished", finishedAt: now, tickets: ended.tickets, failure: ended.failure,
    ...(ended.afterWriting === undefined ? {} : { afterWriting: ended.afterWriting }) }));
}

/**
 * The writer run failed: it holds no slot, and the tickets it had made are kept as they are.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 * @param given why the run failed, and the pool's clock
 * @param given.failure why the run failed
 * @param given.now the pool's clock
 */
export function writerFailed(queue: Queue, id: string, given: { failure: string; now: number }): Queue {
  const { failure, now } = given;
  return replaceWriter(queue, id, (run) => ({ ...notWaiting(run), phase: "finished", finishedAt: now, failure }));
}

/**
 * The tickets the board had filed for a run that ended while it was filing them (HEY-285): a finished run shows them.
 * @param queue the queue the run is on
 * @param id the run's id
 * @param tickets the tickets its record holds
 */
export const writerFiled = (queue: Queue, id: string, tickets: readonly WriterTicket[]): Queue => replaceWriter(queue, id, (run) => ({ ...run, tickets }));

/** The failure a writer run the person stopped begins with: a sweep that reads it leaves the run's tickets as the person left them (A11-498). */
export const STOPPED_ON_THE_BOARD = "stopped on the board";

/**
 * The person stopped the writer run. Its workspace is closed by the caller, and the tickets it already made stay, unqueued (A11-420).
 * @param queue the board's queue of runs
 * @param id the writer run's id
 * @param given the pool's clock, and the tickets the run made and the problem the stop met, if any
 * @param given.now the pool's clock
 * @param given.stopped the tickets the run made, and the problem the stop met, if any
 */
export const stopWriter = (queue: Queue, id: string, given: { now: number; stopped?: Readonly<{ tickets: readonly WriterTicket[]; problem: string | null }> }): Queue => {
  const { now, stopped = { tickets: [], problem: null } } = given;
  return replaceWriter(queue, id, (run) => (run.phase === "finished" ? run : { ...notWaiting(run), phase: "finished", finishedAt: now, tickets: stopped.tickets, failure: joined(STOPPED_ON_THE_BOARD, stopped.problem),
    ...(run.queueAfter === undefined ? {} : { afterWriting: notQueued("the request was stopped on the board") }) }));
};

/**
 * The failure text from its parts, with the empty ones left out, or undefined when none is left. PURE.
 * @param parts the parts of the failure text, each one or null when there is none
 */
export const joined = (...parts: readonly (string | null)[]): string | undefined => {
  const text = parts.filter((part): part is string => part !== null).join("; ");
  return text === "" ? undefined : text;
};

/**
 * Remove a finished writer run from the board. A run still under way is stopped first.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 */
export function dismissWriter(queue: Queue, id: string): Queue {
  const run = findWriter(queue, id);
  if (run === undefined) return queue;
  if (run.phase !== "finished") throw new Error("stop the new-ticket request before you dismiss it");
  return { ...queue, writers: (queue.writers ?? []).filter((other) => other.id !== id) };
}

/**
 * Remove finished new-ticket requests from the board in one step (the notification centre's Clear all): the ones in `ids`, which are the ones the person was shown, or every one when no ids are
 * named. A run still under way, one the person was not shown (it finished after the page last read), and the board's own check runs, stay. PURE.
 * @param queue the board's queue of runs
 * @param ids the ids of the runs the person was shown, or none to name every run
 */
export function dismissFinishedWriters(queue: Queue, ids?: readonly string[]): Queue {
  const named = (run: WriterRun): boolean => ids === undefined || ids.includes(run.id);
  const kept = (queue.writers ?? []).filter((run) => run.phase !== "finished" || isCheckRun(run.mode) || !named(run));
  return { ...queue, writers: kept };
}

/**
 * The writer run `id`, or undefined.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 */
export const writerOf = (queue: Queue, id: string): WriterRun | undefined => findWriter(queue, id);
