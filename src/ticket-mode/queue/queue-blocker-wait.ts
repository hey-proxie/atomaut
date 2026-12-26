// @ts-check
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { replace } from "./queue-entries-and-outcomes.ts";
import type { Entry, Queue } from "./queue-entries-and-outcomes.ts";
import { requeueStopped } from "./queue-pins.ts";
import { hasTicketWaitEnded, unlistedStops } from "../board-view/waits-on.ts";
import { POLL_EVERY_MS } from "../wait-on/wait-watch.ts";
import type { ReleasedWait, StoppedForBlocker, BlockerWait, Release, BlockersRead, BlockerRequeueAt, StoppedStatesAt } from "./queue-blocker-wait.types.ts";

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
  return requeueStopped(queue, key, { now: now, why: "blocker", record: { stoppedForBlocker: { at: now, ...wait } }, drops: ["blockers"], ...(session === undefined ? {} : { session }) });
}

/** Whether the ticket keys `a` and `b` name the same ticket: a worker may write a key in any case. PURE. */
export const isSameKey = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

const doesIncludeKey = (keys: readonly string[] | undefined, key: string): boolean => (keys ?? []).some((each) => isSameKey(each, key));

/**
 * The queued stopped run of the ticket `release` names (or the run a cycle round holds back, `cycleRound.before`) no longer waits on the tickets it lists (HEY-248), or on every ticket it waits on when they are null: they leave its `keys` and are recorded in `released` with what ended the wait (`by`) and when (`now`). The record stays, even with
 * no keys left, so the run resumes its own session and is not planned again. A run's blockers are read afresh before it starts. When a decision ended the wait, each key whose relation the board made itself (`recorded`) is also broken on the
 * run's own record (`brokenBlockers`), since only a decision leaves that relation in the tracker; one a person had made before the wait keeps its ordinary rules. A run that is not queued and stopped, and a key it does not wait on, are left alone. `queue` is
 * returned itself then. PURE.
 */
export function releaseWait(queue: Queue, release: Release): Queue {
  const own = queue.entries.find((entry) => isSameKey(entry.ticket.key, release.key));
  const round = own?.cycleRound;
  const target = round?.before ?? own;
  const released = target === undefined ? undefined : withoutWaits(target, release);
  if (own === undefined || released === undefined) return queue;
  return replace(queue, own.ticket.key, () => (round === undefined ? released : { ...own, cycleRound: { ...round, before: released } }));
}

/** The queued stopped run `entry` without its wait on the tickets `release` names, or undefined when it does not wait on one of them. See {@link releaseWait}. PURE. */
function withoutWaits(entry: Entry, release: Release): Entry | undefined {
  const { blockers, by, now } = release;
  const stopped = entry.stoppedForBlocker;
  const freed = stopped?.keys.filter((waited) => blockers === null || blockers.some((named) => isSameKey(named, waited))) ?? [];
  if (stopped === undefined || freed.length === 0 || entry.phase !== "queued") return undefined;
  const kept = { ...stopped, keys: stopped.keys.filter((waited) => !freed.includes(waited)), released: [...(stopped.released ?? []), ...freed.map((freedKey): ReleasedWait => ({ key: freedKey, by, at: now }))] };
  const broken = by === "decision" ? freed.filter((freedKey) => doesIncludeKey(stopped.recorded, freedKey)) : [];
  const brokenBlockers = [...(entry.brokenBlockers ?? []).filter(({ key }) => !broken.includes(key)), ...broken.map((brokenKey) => ({ key: brokenKey, reason: "a person's decision ended the wait", since: now, by: "decision" as const }))];
  return { ...withoutKeys(entry, "blockers"), stoppedForBlocker: kept, ...(brokenBlockers.length > 0 ? { brokenBlockers } : {}) };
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
  return { ...stopped, keys: remaining, listed, ...(released === undefined ? {} : { released }) };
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
const wasReadLately = ({ readAt }: StoppedForBlocker, now: number): boolean => readAt !== undefined && now - readAt < POLL_EVERY_MS;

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
