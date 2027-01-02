/**
 * Why each held pull request is held (HEY-694), as one label: pure over the queue and the record of holds. The first reason that applies wins, in the order of {@link reasonOf}.
 * `hold:board` holds the pull request; the label only says why, so none starts with `hold:`, which every arm bot reads as a hold.
 *
 * @module
 */
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { hasRound, isSpared, isWaitedOn } from "./decide.ts";
import type { Hold, Holds } from "./decide.types.ts";
import type { HeldReason, ReasonLabel, Reasons } from "./reason.types.ts";

/** The reason label of every pull request of the `queue` that is held and has one, by what is `held`: on the record of holds, or by the queue's record of three removals. */
export function reasonsOf(queue: Queue, held: Holds): Reasons {
  const removed = removedTooOften(queue);
  const urls = new Set([...Object.keys(held), ...removed]);
  return new Map([...urls].flatMap((url) => {
    const reason = reasonOf(queue, { url, hold: held[url], isRemoved: removed.has(url) });
    return reason === null ? [] : [[url, reason] as const];
  }));
}

/** The open pull requests of `queue` that it removed three times, whose hold label is on: the queue's record of each says so, under the card a hold puts over it (`holding`). */
function removedTooOften(queue: Queue): ReadonlySet<string> {
  return new Set(queue.entries.flatMap((entry) => openPulls(entry).map(({ url }) => url).filter((url) => {
    const card = entry.queueHeads?.[url];
    const record = card?.holding === undefined ? card : card.holding.before;
    return record?.step === "held" && record.held === true;
  })));
}

/** The one reason for the pull request at `url` of `queue`, by its `hold` and whether the queue's three removals hold it (`isRemoved`), or null. A record the code host `refused` is not a hold yet, and says nothing. */
function reasonOf(queue: Queue, { url, hold, isRemoved }: HeldReason): ReasonLabel | null {
  const record = hold?.refused === true ? undefined : hold;
  return recordedReason(queue, url, record) ?? (isRemoved ? "kept failing in the queue" : null) ?? stoppedReason(queue, record);
}

/** The reason the `record` of the pull request at `url` or a round of the `queue` gives, or null. */
function recordedReason(queue: Queue, url: string, record: Hold | undefined): ReasonLabel | null {
  if (record === undefined) return null;
  if (record.byHand !== undefined || record.person !== undefined || record.onPurpose !== undefined) return "held by a person";
  if (isAsking(record)) return "waits for an answer";
  if (isBeingMended(queue, url, record)) return "worker is fixing";
  if (record.review === undefined) return null;
  return record.review.by === null ? "waits for review" : "review asked for changes";
}

/** Whether the record holds for an `ask` that is still open: one answered, or let go unanswered, waits for no answer. */
const isAsking = ({ ask }: Hold): boolean => ask !== undefined && ask.answered !== true && ask.dropped !== true;

/** Whether a worker is at the pull request at `url`: a round of `queue` that is not spared it, or the run of `record` ({@link isAtWork}). */
function isBeingMended(queue: Queue, url: string, record: Hold): boolean {
  if (queue.entries.some((entry) => hasRound(entry) && !isSpared(entry, url) && isOpenOf(entry, url))) return true;
  return queue.entries.some((entry) => entry.ticket.key === record.key && isAtWork(entry, record));
}

/** Whether the run `entry`, no round for the pull request its record holds, is at work on it: a first run or a retry, or one that has had the answer to its `ask`. A talk session is a person's. */
const isAtWork = (entry: Entry, { ask }: Hold): boolean => entry.phase !== "finished" && entry.talk !== true && (ask !== undefined || entry.review === undefined);

const isOpenOf = (entry: Entry, url: string): boolean => openPulls(entry).some((pull) => pull.url === url);

/** "worker stopped" for a `record` kept for a run of `queue` that has not answered: it crashed, was stopped or handed back. */
function stoppedReason(queue: Queue, record: Hold | undefined): ReasonLabel | null {
  const entry = record === undefined ? undefined : queue.entries.find((each) => each.ticket.key === record.key);
  return entry !== undefined && isWaitedOn(entry) ? "worker stopped" : null;
}
