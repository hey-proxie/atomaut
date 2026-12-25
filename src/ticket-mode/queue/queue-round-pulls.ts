// @ts-check
import { withoutBoardRecords } from "../decisions/board-records.ts";
import type { PullState } from "../ticket-source/source.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { find, replace, type Entry, type Queue } from "./queue-entries-and-outcomes.ts";
import { briefsWorker, heldDecisionsOf, type HeldDecision } from "./held-decisions.ts";
import { type ApprovedPull, logEvent, logHas, logOf, type RoundCause, type RunEvent } from "./run-log.ts";
import { ticketTextRead } from "./queue-held-text.ts";
import { decisionsOf } from "../decisions/ticket-decisions.ts";
import type { TicketRead } from "../ticket-source/ticket-read.ts";
import { finish, recordPullStates } from "./queue-transitions.ts";
import { withoutKeys } from "../../lib/without-keys.ts";

/**
 * Whether a run is a queued review round: it answers the pull requests it names and has not started. A talk session is a person's, and keeps the pull requests it borrowed. PURE.
 * @param entry the run
 */
export const isQueuedRound = (entry: Entry): boolean => entry.phase === "queued" && entry.review !== undefined && entry.talk !== true && entry.plan === undefined;

/**
 * The queued review rounds on the board. PURE.
 * @param queue the queue holding the rounds
 */
export const queuedRounds = (queue: Queue): Entry[] => queue.entries.filter(isQueuedRound);

/**
 * Whether a state ends a pull request's part in a round: it merged, or it closed.
 * @param state the pull request's state
 */
const ended = (state: PullState | undefined): boolean => state === "merged" || state === "closed";

/** What the board did about the round of a ticket: the pull requests that left it, and whether the round went with them. */
export type RoundSettled = Readonly<{ left: readonly string[]; dropped: boolean }>;

/**
 * The round of `key` with the states read of the pull requests that ended recorded in its `pullStates`, which is how a finished run's merged or closed pull requests stop being open ({@link openPulls}). They stay in `review`, which keeps a pull request closed with work no branch holds listed, and the round's pull requests are all judged when it ends. PURE.
 * @param queue the queue the round is in
 * @param key the round's ticket key
 * @param options the open pull requests that ended, by URL, and the state read of each pull request, by URL
 * @param options.left the open pull requests that ended, by URL
 * @param options.states the state read of each pull request, by URL
 */
const settle = (queue: Queue, key: string, { left, states }: { left: readonly string[]; states: Readonly<Record<string, PullState>> }): Queue =>
  replace(queue, key, (round) => ({ ...round, pullStates: { ...round.pullStates, ...Object.fromEntries(left.map((url) => [url, states[url]])) } }));

/**
 * The queued round of `key` after the watch read its pull requests (`states`, by URL): a pull request that merged or closed is no longer one of its open pull requests and stops holding its files (see {@link settle}). A round left with a pull request
 * open goes on with that one. A round left with none is dropped: it answers nothing and would go on holding its files, so the ticket goes back to the board as the finished run it continued, ended on `reviewed` with its pull requests and their states, and
 * the sweep that settles a finished run completes the ticket, or queues its next plan step, from there. The watch reads these pull requests, not the tracker sweep, because a queued round is not finished. A round that is not queued, or whose pull requests are all still open, is left as it is. PURE.
 * @param queue the queue holding the rounds
 * @param key the round's ticket key
 * @param options the state read of each pull request, by URL, and the time of the read
 * @param options.states the state read of each pull request, by URL
 * @param options.now the time of the read
 */
export function settleRoundPulls(queue: Queue, key: string, { states, now }: { states: Readonly<Record<string, PullState>>; now: number }): Queue {
  const settled = roundSettled(queue, key, states);
  const entry = find(queue, key);
  if (settled === null || entry === undefined) return queue;
  const logged = logMerged(queue, key, { urls: settled.left, states, now });
  return settled.dropped ? drop(logged, entry, { states, now }) : settle(logged, key, { left: settled.left, states });
}

/** What settles a Decisions round with no worker: the ticket's text the reviewer's approval was judged against, read at `read.readAt` before the pull requests were, the head of each pull request it approved, and `now`. */
export type Settlement = Readonly<{ read: TicketRead; approved: readonly ApprovedPull[]; now: number }>;

/**
 * `queue` with the Decisions round of `key` ended as `reviewed`, with no worker, as `settlement` proves it. The run's `briefedAgainst` moves to the text that was judged, so the same decision queues no second round and a later one still does.
 * The run ends as of `read.readAt`, so feedback posted while the pull requests were read is still new to the watch. `queue` is returned as it is when the round no longer {@link waitsOnlyForDecision}, a pull request of it is not among the
 * approved, or a newer decision landed on the run since that text was read. PURE.
 * @param queue the queue holding the rounds
 * @param key the round's ticket key
 * @param settlement what proves the round settled
 * @param settlement.read the ticket's text the approval was judged against, read before the pull requests were
 * @param settlement.approved the pull requests approved, with the head of each
 * @param settlement.now the time of the settlement
 */
export function endSettledRound(queue: Queue, key: string, settlement: Settlement): Queue {
  const { read, approved, now } = settlement;
  const moved = ticketTextRead(queue, key, read);
  const entry = find(moved, key);
  if (entry === undefined || !waitsOnlyForDecision(moved, entry) || withoutBoardRecords(decisionsOf(entry.ticket.description) ?? "", entry.boardRecords) !== withoutBoardRecords(decisionsOf(read.description) ?? "", entry.boardRecords)) return queue;
  if (!openPulls(entry).every((pull) => approved.some(({ url }) => url === pull.url))) return queue;
  const settled = replace(moved, key, () => ({ ...unheld(entry), briefedAgainst: read, decisionsSettled: { pulls: approved } }));
  const logged = logEvent(settled, key, { at: now, body: { kind: "round-dropped", ...droppedCause(moved, entry), approved } });
  return finish(logged, key, { outcome: { kind: "reviewed", prs: entry.review ?? [] }, now: read.readAt });
}

/**
 * Whether `entry` is a queued round of `queue` that exists only to answer a change of the Decisions, and that no worker has begun: a round that also answers feedback, a Respond, a conflict or a stand-off has work an approval may not cover,
 * and one that started and crashed may have left unpushed work. So may the run before it, unless it ended {@link ANSWERED}. PURE.
 * @param queue the queue holding the rounds
 * @param entry the round
 */
export function waitsOnlyForDecision(queue: Queue, entry: Entry): boolean {
  const { decisions, feedback, asked, conflict, capRound, standoff } = entry;
  if (!isQueuedRound(entry) || decisions !== true || asked === true) return false;
  const answersMore = [feedback, conflict, capRound].some((other) => other !== undefined) || (standoff !== undefined && standoff.stage !== "done");
  const end = lastEndOf(queue, entry.ticket.key);
  return !answersMore && end !== undefined && ANSWERED.has(end.outcome) && queuedRoundCause(queue, entry.ticket.key).cause === "decisions";
}

/**
 * `queue` with the round of `key` ended as `reviewed`, with no worker, since its pull requests are `approved` (HEY-363). `briefedAgainst` does not move and no Decisions are settled, so a change of them still gets its own round. The run ends as of `readAt`, so feedback posted while the pull requests were read is still new to the watch.
 * `queue` is returned as it is when the round no longer {@link answersOnlyBlocks} or a pull request of it is not among the approved. PURE.
 * @param queue the queue holding the rounds
 * @param key the round's ticket key
 * @param settlement what proves the round settled
 * @param settlement.approved the pull requests approved, with the head of each
 * @param settlement.readAt when the reads that saw them approved began
 * @param settlement.now the time of the settlement
 */
export function endApprovedRound(queue: Queue, key: string, { approved, readAt, now }: Readonly<{ approved: readonly ApprovedPull[]; readAt: number; now: number }>): Queue {
  const entry = find(queue, key);
  if (entry === undefined || !answersOnlyBlocks(queue, entry) || !openPulls(entry).every((pull) => approved.some(({ url }) => url === pull.url))) return queue;
  const ended = replace(queue, key, () => withoutKeys(unheld(entry), "feedback", "capRound", "approvedPulls"));
  const logged = logEvent(ended, key, { at: now, body: { kind: "round-dropped", ...droppedCause(queue, entry), approved } });
  return finish(logged, key, { outcome: { kind: "reviewed", prs: entry.review ?? [] }, now: readAt });
}

/**
 * Whether `entry` is a queued round of `queue` that answers only the reviewer's requested changes (its `round` event is marked with `blocks`, HEY-363), and that no worker has begun: not one that also answers a Decisions change, a Respond, a conflict or an open stand-off, or follows a run that did not end {@link ANSWERED}. PURE.
 * @param queue the queue holding the rounds
 * @param entry the round
 */
export function answersOnlyBlocks(queue: Queue, entry: Entry): boolean {
  if (!isQueuedRound(entry) || holdsOtherWork(entry)) return false;
  const end = lastEndOf(queue, entry.ticket.key);
  return end !== undefined && ANSWERED.has(end.outcome) && waitingRoundOf(queue, entry.ticket.key)?.blocks !== undefined;
}

/**
 * Whether a queued round holds work an approval does not cover: a Decisions change, a Respond, a conflict or an open stand-off. PURE.
 * @param entry the queued round
 * @param entry.decisions set when a change of the Decisions is to be answered
 * @param entry.asked set when a person's Respond is
 * @param entry.conflict the conflict it resolves
 * @param entry.standoff the stand-off the run holds
 */
function holdsOtherWork({ decisions, asked, conflict, standoff }: Entry): boolean {
  const standsOff = standoff !== undefined && standoff.stage !== "done";
  return decisions === true || asked === true || conflict !== undefined || standsOff;
}

/** The outcomes of a run that left nothing but its pull requests' review: any other may hold a question or unpushed work that the round is to take up. */
const ANSWERED: ReadonlySet<string> = new Set(["reviewed", "ready-pr"]);

/**
 * The newest `finished` event in the log of `key` on `queue`: how and when the run the queued round continues ended. PURE.
 * @param queue the queue holding the rounds
 * @param key the ticket's key
 */
export const lastEndOf = (queue: Queue, key: string) => logOf(queue, key).findLast((event) => event.kind === "finished");

/**
 * The round `entry` ended as the finished run it continued: `reviewed` on its pull requests, which are recorded with the `states` read of them, for the sweep that settles a finished run. PURE.
 * @param queue the queue holding the rounds
 * @param entry the round that will not run
 * @param options the state read of each pull request, by URL, and the time it ends
 * @param options.states the state read of each pull request, by URL
 * @param options.now the time it ends
 */
function drop(queue: Queue, entry: Entry, { states, now }: { states: Readonly<Record<string, PullState>>; now: number }): Queue {
  const review = entry.review ?? [];
  const dropped = logRoundDropped(replace(queue, entry.ticket.key, () => unheld(entry)), entry, { states, now });
  const ended = finish(dropped, entry.ticket.key, { outcome: { kind: "reviewed", prs: review }, now });
  const read = review.flatMap(({ url }) => (states[url] === undefined ? [] : [[url, states[url]] as const]));
  return recordPullStates(ended, new Map([[entry.ticket.key, Object.fromEntries(read)]]), now);
}

/**
 * The queued round `entry` without what holds it back and since when, which is not the finished run's. PURE.
 * @param entry the queued round
 */
const unheld = (entry: Entry) => withoutKeys(entry, "waitSince", "sessionWait", "fitWait", "stoppedForBlocker", "ciHold", "pathsFailure", "pathsRetryAt");

/**
 * `queue` with the `round-dropped` event of the queued round `entry`: what it was to answer, which of its pull requests `states` says merged, and which it says nothing of. PURE.
 * @param queue the queue whose log is written
 * @param entry the round that will not run
 * @param read what was read of it, and when
 * @param read.states the state of each of its pull requests, by address
 * @param read.now when it was dropped
 */
export function logRoundDropped(queue: Queue, entry: Entry, read: Readonly<{ states: Readonly<Record<string, PullState>>; now: number }>): Queue {
  const { states, now } = read;
  const urls = (entry.review ?? []).map(({ url }) => url);
  const merged = urls.filter((url) => states[url] === "merged");
  const unread = openPulls(entry).map(({ url }) => url).filter((url) => states[url] === undefined);
  return logEvent(queue, entry.ticket.key, { at: now, body: { kind: "round-dropped", ...droppedCause(queue, entry), merged, ...(unread.length === 0 ? {} : { unread }) } });
}

/**
 * What the dropped round `entry` was to answer: the Decisions it gained while it waited, or that were held when it was queued ({@link heldForQueuedRound}), else what its `round` event in the log of `queue` says ({@link queuedRoundCause}). PURE.
 * @param queue the queue the round is in
 * @param entry the dropped round
 */
function droppedCause(queue: Queue, entry: Entry): Readonly<{ cause: RoundCause | null; reason: string | null }> {
  if (entry.decisionsAsked !== undefined) return { cause: "decisions", reason: entry.decisionsAsked };
  const held = heldForQueuedRound(queue, entry.ticket.key);
  return held === null ? queuedRoundCause(queue, entry.ticket.key) : { cause: "decisions", reason: held.reason };
}

/**
 * Whether `event` queued a worker's round. A re-review and a talk session are logged as rounds and queue none. PURE.
 * @param event the run's event
 */
const queuesWorker = (event: RunEvent): event is Extract<RunEvent, { kind: "round" }> => event.kind === "round" && event.cause !== "rereview" && event.cause !== "talk";

/**
 * The cause and reason of the newest worker's `round` event in the `queue` log of `key` with no `started` event after it: the round that was queued and never ran. Both are null when the log holds none. PURE.
 * @param queue the queue holding the rounds
 * @param key the ticket's key
 */
function queuedRoundCause(queue: Queue, key: string): Readonly<{ cause: RoundCause | null; reason: string | null }> {
  const queued = waitingRoundOf(queue, key);
  return queued === undefined ? { cause: null, reason: null } : { cause: queued.cause, reason: queued.reason };
}

/** The newest worker's `round` event in the log of `key` on `queue` with no `started` event after it, or undefined. PURE. */
function waitingRoundOf(queue: Queue, key: string) {
  const log = logOf(queue, key);
  const started = log.findLastIndex((event) => event.kind === "started");
  return log.slice(started + 1).findLast(queuesWorker);
}

/**
 * The decision that was held when the round of `key` still waiting to start was queued on `queue`, or null for none: that round was to answer it, and no worker has been given it. PURE.
 * @param queue the queue holding the rounds
 * @param key the ticket's key
 */
function heldForQueuedRound(queue: Queue, key: string): HeldDecision | null {
  const log = logOf(queue, key);
  const started = log.findLastIndex((event) => event.kind === "started");
  const queued = log.findIndex((event, at) => at > started && briefsWorker(event));
  return queued === -1 ? null : heldDecisionsOf(log.slice(0, queued)).open;
}

/**
 * Log each pull request in `urls` merged, once: the log has not seen it merge.
 * @param queue the queue holding the rounds
 * @param key the ticket's key
 * @param options the pull requests to check, by URL, the state read of each pull request, by URL, and the time of the read
 * @param options.urls the pull requests to check, by URL
 * @param options.states the state read of each pull request, by URL
 * @param options.now the time of the read
 */
function logMerged(queue: Queue, key: string, { urls, states, now }: { urls: readonly string[]; states: Readonly<Record<string, PullState>>; now: number }): Queue {
  return urls.filter((url) => states[url] === "merged" && !logHas(queue, key, (event) => event.kind === "merged" && event.url === url))
    .reduce((next, url) => logEvent(next, key, { at: now, body: { kind: "merged", url } }), queue);
}

/**
 * What {@link settleRoundPulls} would do with the round of `key` given `states`, or null when none of its pull requests ended. PURE.
 * @param queue the queue holding the rounds
 * @param key the round's ticket key
 * @param states the state read of each pull request, by URL
 */
export function roundSettled(queue: Queue, key: string, states: Readonly<Record<string, PullState>>): RoundSettled | null {
  const entry = find(queue, key);
  if (entry === undefined || !isQueuedRound(entry)) return null;
  const left = settledPulls(entry, states);
  if (left.length === 0) return null;
  return { left, dropped: left.length === openPulls(entry).length };
}

/**
 * The open pull requests of a queued round that merged or closed, by URL, among the `states` the watch read. A pull request already read ended is no longer open, and is not settled twice. PURE.
 * @param entry the queued round
 * @param states the state read of each pull request, by URL
 */
function settledPulls(entry: Entry, states: Readonly<Record<string, PullState>>): string[] {
  return openPulls(entry).map(({ url }) => url).filter((url) => ended(states[url]));
}
