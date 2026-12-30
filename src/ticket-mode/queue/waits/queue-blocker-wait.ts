// @ts-check
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { blockersOf, hasTicketWaitEnded, unlistedStops } from "../../board-view/waits-on.ts";
import { POLL_EVERY_MS } from "../../wait-on/wait-watch.ts";
import type { Entry, Queue } from "../queue-entries-and-outcomes.ts";
import { replace } from "../queue-entries-and-outcomes.ts";
import { requeueStopped } from "../queue-pins.ts";
import type { BlockerRequeueAt, BlockersRead, BlockerWait, FreedKeys, MadeRelations, PullBaselines, PullWait, Release, ReleasedWait, StoppedForBlocker, StoppedRunChange, StoppedStatesAt } from "./queue-blocker-wait.types.ts";

/**
 * A live run whose worker waits on the tickets `wait.keys` is queued again behind them (A11-272), as {@link requeueStopped} queues one, with `stoppedForBlocker` saying when and on what, and `session` the Claude session
 * its agent had. Its `blockers` go, so the next fill reads them afresh, with the relation the board has just recorded. Only a live entry is changed. PURE.
 * A ticket can take hours or days, and a run left running while its worker waits on one would hold a slot and its whole footprint that long, so the two would wait on each other.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param given the wait the worker declared, with its session
 * @param given.session the Claude session the agent had
 * @param given.wait the wait: the keys it queues the run behind, and the other events its note declared
 * @param given.now the time, in ms
 */
export function requeueBehindBlocker(queue: Queue, key: string, { now, session, ...wait }: BlockerWait & BlockerRequeueAt): Queue {
  return requeueStopped(queue, key, { now: now, why: "blocker", record: { stoppedForBlocker: { at: now, ...wait } }, drops: ["blockers"], ...(session !== undefined && { session }) });
}

/** Whether the ticket keys `a` and `b` name the same ticket: a worker may write a key in any case. PURE. */
export const isSameKey = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

const doesIncludeKey = (keys: readonly string[] | undefined, key: string): boolean => (keys ?? []).some((each) => isSameKey(each, key));

/**
 * The queued stopped run of the ticket `release` names (or the run a cycle round holds back, `cycleRound.before`) no longer waits on the tickets it lists (HEY-248), or on every ticket it waits on when they are null: they leave its `keys` and are recorded in `released` with what ended the wait (`by`) and when (`now`). The record stays, even with
 * no keys left, so the run resumes its own session and is not planned again. A run's blockers are read afresh before it starts. A released key whose relation the board made and the tracker still has is also broken on the run's own record (`brokenBlockers`): after a decision that is each
 * key in `recorded`, since a decision removes no relation, and after a deadline or a pull request each key in `unremoved` (HEY-557). An `unlink` leaves none. A relation a person had made before the wait keeps its ordinary rules. A run that is not queued and stopped, and a key it does not wait on, are left alone. `queue` is
 * returned itself then. PURE.
 */
export function releaseWait(queue: Queue, release: Release): Queue {
  return onStoppedRun(queue, release.key, (target) => withoutWaits(target, release));
}

/**
 * Record on the stopped run `key` which of its keys' relations the board made (HEY-557), when it is still queued on the same stop (`at`). A key a decision released while the relation was being written is broken on the run, as {@link releaseWait} would have. PURE.
 * @param queue the queue the stopped run is in
 * @param key the ticket key of the stopped run
 * @param made the stop's time, and the keys whose relation the board made
 * @param made.at when the stop was recorded, in ms
 * @param made.recorded the keys whose relation the board made
 */
export function recordRelations(queue: Queue, key: string, { at, recorded }: MadeRelations): Queue {
  return onStoppedRun(queue, key, (target) => withRelations(target, { at, recorded }));
}

/** The queued stopped run `entry` with the relations `recorded` as made for its stop at `at`, or undefined when it is not queued on that stop. PURE. */
function withRelations(entry: Omit<Entry, "cycleRound">, { at, recorded }: MadeRelations): Omit<Entry, "cycleRound"> | undefined {
  const stopped = entry.stoppedForBlocker;
  if (entry.phase !== "queued" || stopped?.at !== at) return undefined;
  const decided = (stopped.released ?? []).filter(({ key, by }) => by === "decision" && doesIncludeKey(recorded, key));
  const next = { ...entry, stoppedForBlocker: { ...stopped, recorded } };
  const [first] = decided;
  if (first === undefined) return next;
  return { ...next, brokenBlockers: withBrokenRelations(next, { freed: decided.map(({ key }) => key), release: { key: entry.ticket.key, blockers: null, by: "decision", now: first.at } }) };
}

/** `queue` with `change` made to the run of `key`, or to the run a cycle round holds back in its place; `queue` itself when `change` answers undefined. PURE. */
function onStoppedRun(queue: Queue, key: string, change: StoppedRunChange): Queue {
  const own = queue.entries.find((entry) => isSameKey(entry.ticket.key, key));
  const round = own?.cycleRound;
  const target = round?.before ?? own;
  const changed = target === undefined ? undefined : change(target);
  if (own === undefined || changed === undefined) return queue;
  return replace(queue, own.ticket.key, () => (round === undefined ? changed : { ...own, cycleRound: { ...round, before: changed } }));
}

/** The queued stopped run `entry` without its wait on the tickets `release` names, or undefined when it does not wait on one of them. See {@link releaseWait}. PURE. */
function withoutWaits(entry: Entry, release: Release): Entry | undefined {
  const { blockers, by, now, pull } = release;
  const stopped = entry.stoppedForBlocker;
  const freed = stopped?.keys.filter((waited) => blockers === null || blockers.some((named) => isSameKey(named, waited))) ?? [];
  if (stopped === undefined || freed.length === 0 || entry.phase !== "queued") return undefined;
  const kept = { ...stopped, keys: stopped.keys.filter((waited) => !freed.includes(waited)), released: [...(stopped.released ?? []), ...freed.map((freedKey): ReleasedWait => ({ key: freedKey, by, at: now, ...(pull !== undefined && { pull }) }))] };
  const brokenBlockers = withBrokenRelations(entry, { freed, release });
  return { ...withoutKeys(entry, "blockers"), stoppedForBlocker: kept, ...(brokenBlockers.length > 0 && { brokenBlockers }) };
}

/** The broken blockers of the run `entry` after `release` let go of `freed`. PURE. */
function withBrokenRelations(entry: Entry, { freed, release }: FreedKeys): NonNullable<Entry["brokenBlockers"]> {
  const { by, now, unremoved } = release;
  const before = entry.brokenBlockers ?? [];
  if (by === "unlink") return before;
  const left = by === "decision" ? entry.stoppedForBlocker?.recorded : unremoved;
  const broken = freed.filter((freedKey) => doesIncludeKey(left, freedKey));
  return [...before.filter(({ key }) => !broken.includes(key)), ...broken.map((key) => ({ key, reason: brokenReason(release), since: now, by }))];
}

/** Why the key a release let go of is broken on a run's own record, by what ended the wait: `by` a cause, and the `pull` request where one did. PURE. */
function brokenReason({ by, pull }: Release): string {
  if (by === "decision") return "a person's decision ended the wait";
  return pull === undefined ? "the deadline its worker gave has passed" : `the pull request its worker waited for has ${pull.state === "open" ? "opened" : "merged"}`;
}

/**
 * What the read `read` of the blockers of the run `stopped` stands for does to its record (HEY-248): each waited key the read lists is noted in `listed`, and a noted key a later read no longer lists was unlinked in the tracker, so it is released.
 * A key no read ever listed is not: the tracker may never have taken the relation. PURE.
 */
export function noteListedStops(stopped: StoppedForBlocker, read: BlockersRead): StoppedForBlocker {
  const noted = stopped.listed ?? [];
  const unlinked = stopped.keys.filter((waited) => doesIncludeKey(noted, waited) && !doesIncludeKey(read.found, waited));
  const remaining = stopped.keys.filter((waited) => !unlinked.includes(waited));
  const listed = remaining.filter((waited) => doesIncludeKey(noted, waited) || doesIncludeKey(read.found, waited));
  const released = unlinked.length === 0 ? stopped.released : [...(stopped.released ?? []), ...unlinked.map((freedKey): ReleasedWait => ({ key: freedKey, by: "unlink", at: read.at }))];
  return { ...stopped, keys: remaining, listed, ...(released !== undefined && { released }) };
}

/**
 * Whether a run starts by resuming the Claude session the board stopped it in: a run stopped for an update (A11-169), for a wait on another ticket (A11-272), held at the host's expired Claude login (HEY-120), or held for its ticket's CI spend (A11-261).
 * @param entry the run
 */
export const doesResumeStoppedSession = (entry: Entry): boolean => entry.stoppedForUpdate !== undefined || entry.stoppedForBlocker !== undefined || entry.stoppedForLogin !== undefined || entry.ciHold !== undefined;

/**
 * The keys of a queued stopped run whose states the board is due to read at `now`: those the tracker's blockers, once read, do not list, since no blocker read carries their states, and whose wait has not ended as last
 * read. At most one read a minute ({@link POLL_EVERY_MS}), as the wait's own reading. None before the blockers are read, since a run whose blockers are unread does not start (`fill`). PURE.
 * @param entry the run
 * @param now the time, in ms
 */
export function unlistedKeysDue(entry: Entry, now: number): string[] {
  const stopped = entry.stoppedForBlocker;
  if (stopped === undefined || !hasBlockersRead(entry) || wasReadLately(stopped, now)) return [];
  return unlistedStops(entry).filter((key) => !hasTicketWaitEnded(stopped.states?.[key] ?? "unknown"));
}

/**
 * Whether a queued run's blockers have been read since it was queued.
 * @param entry the run
 */
const hasBlockersRead = (entry: Entry): boolean => entry.phase === "queued" && entry.blockers !== undefined;

/**
 * Whether the states a stopped run waits on were read less than {@link POLL_EVERY_MS} before `now`.
 * @param stopped the record of the stopped run
 * @param stopped.readAt when its states were last read, in ms
 * @param now the time, in ms
 */
const wasReadLately = ({ readAt }: StoppedForBlocker, now: number): boolean => isWithinPoll(readAt, now);

/** Whether `at` is less than {@link POLL_EVERY_MS} before `now`; false with no time. PURE. */
const isWithinPoll = (at: number | undefined, now: number): boolean => at !== undefined && now - at < POLL_EVERY_MS;

/**
 * Record the tracker's state of each unlisted key of the queued stopped run `key`, as read at `now` (see {@link unlistedKeysDue}). A key the read left out keeps what it had. PURE.
 * @param queue the queue the stopped run is in
 * @param key the ticket key of the stopped run
 * @param read the tracker's state of each key read, and when it was read
 * @param read.states the tracker's state of each key read
 * @param read.now the time of the read, in ms
 */
export function recordStoppedStates(queue: Queue, key: string, { states, now }: StoppedStatesAt): Queue {
  return replace(queue, key, (entry) => {
    const stopped = entry.stoppedForBlocker;
    if (stopped === undefined || entry.phase !== "queued") return entry;
    return { ...entry, stoppedForBlocker: { ...stopped, states: { ...stopped.states, ...Object.fromEntries(states) }, readAt: now } };
  });
}

/**
 * The waits on pull requests a queued stopped run is due to read at `now` (HEY-557), by key: those on a ticket it still waits on whose state, as last read, has not ended the wait. At most one read a minute ({@link POLL_EVERY_MS}). PURE.
 * @param entry the run
 * @param now the time, in ms
 */
export function pullWaitsDue(entry: Entry, now: number): [string, PullWait][] {
  const stopped = entry.stoppedForBlocker;
  if (entry.phase !== "queued" || stopped?.pullWaits === undefined || isWithinPoll(stopped.pullsReadAt, now)) return [];
  const ended = blockersOf(entry).filter(({ state }) => hasTicketWaitEnded(state));
  return Object.entries(stopped.pullWaits).filter(([waited]) => doesIncludeKey(stopped.keys, waited) && ended.every(({ key }) => !isSameKey(key, waited)));
}

/**
 * Record what a read of the pull request waits of the stopped run `key` found (HEY-557), when it is still queued on the same stop (`at`): what had merged at each key's first read, which is kept, and when it was read. PURE.
 * @param queue the queue the stopped run is in
 * @param key the ticket key of the stopped run
 * @param read the stop's time, what had merged for each key read, and when
 */
export function recordPullReads(queue: Queue, key: string, read: PullBaselines): Queue {
  return onStoppedRun(queue, key, (target) => withPullReads(target, read));
}

/** The queued stopped run `entry` with what a read found (`mergedBefore`, at `now`) recorded, or undefined when it is not queued on the stop of `at`. PURE. */
function withPullReads(entry: Omit<Entry, "cycleRound">, { at, mergedBefore, now }: PullBaselines): Omit<Entry, "cycleRound"> | undefined {
  const stopped = entry.stoppedForBlocker;
  if (entry.phase !== "queued" || stopped?.at !== at) return undefined;
  const pullWaits = Object.fromEntries(Object.entries(stopped.pullWaits ?? {}).map(([key, wait]) => [key, wait.mergedBefore === undefined && mergedBefore[key] !== undefined ? { ...wait, mergedBefore: mergedBefore[key] } : wait]));
  return { ...entry, stoppedForBlocker: { ...stopped, pullWaits, pullsReadAt: now } };
}
