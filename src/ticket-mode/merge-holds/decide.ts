/**
 * Which pull requests the board holds out of the merge queue, for a round or for a person (HEY-305): pure over the queue and what the board already holds.
 *
 * A run parked on a person keeps them held too (HEY-404, `ask.ts`).
 * A run with a round queued or running keeps its open pull requests held, so none merges at the head the round is to change. That hold is lifted by a round that answered (`reviewed` or `ready-pr`), or by the ticket leaving the queue: a round
 * that crashed, was stopped or handed back to a person has not answered what it was for. A pull request a person holds stays held whatever the queue says, until the watch of the person's holds (`person.ts`) reads that hold lifted.
 * A round holds the pull requests it is for, not those its record spares (HEY-694, `round-scope.ts`), and one known not to be approved only once the round has lasted {@link SHORT_ROUND_MILLISECONDS} ({@link isTooSoonToHold}).
 *
 * @module
 */
import { openPulls, pullsOf } from "../board-view/view-types-and-filters.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { AnswersFile } from "../session-asks/session-answers.types.ts";
import { LIFTING_OUTCOMES, parksClearOfMerge, withAsks } from "./ask.ts";
import type { Hold, HoldChanges, Holds, PurposeHold, ReviewHold, RoundPlacement } from "./decide.types.ts";

/** How long a round must have lasted before it holds a pull request that is not approved: one that ends sooner would set a hold and lift it again with no push. */
export const SHORT_ROUND_MILLISECONDS = 180_000;

/** The difference between the holds the `queue`, the people and the asks the session has not answered by `answers` want and those the board has `recorded`. */
export function holdChanges(queue: Queue, recorded: Holds, answers: AnswersFile): HoldChanges {
  const held = withAsks(recorded, queue, answers);
  const asks = Object.keys(held).filter((url) => JSON.stringify(held[url].ask) !== JSON.stringify(recorded[url]?.ask));
  const forRounds = wantedByRounds(queue, held);
  const wanted = new Map([...wantedByRecord(held), ...forRounds]);
  const rest = Object.entries(held).filter(([url]) => !wanted.has(url)).map(([url, hold]) => ({ url, act: unwanted(queue, url, hold) }));
  const urlsTo = (act: "lift" | "forget"): string[] => rest.filter((each) => each.act === act).map(({ url }) => url);
  const place = [...wanted].filter(([url]) => recorded[url] === undefined || held[url]?.refused === true).map(([url, key]) => ({ url, key }));
  return { place, lift: urlsTo("lift"), forget: urlsTo("forget"), claim: forRounds.keys().filter((url) => recorded[url]?.forPerson === true).toArray(), asks };
}

/** The pull requests of the `queue` that are to be held for a round, by what is `held` already, each with its ticket's key. */
function wantedByRounds(queue: Queue, held: Holds): ReadonlyMap<string, string> {
  return new Map(queue.entries.flatMap((entry) => heldForRound(entry, held).map((url) => [url, entry.ticket.key] as const)));
}

/**
 * The open pull requests of the run `entry` its round is to hold. A round that ended with no answer is owed the hold of one it was for and had not yet held for want of an approval, when `held` has no hold of it or a refused one.
 */
function heldForRound(entry: Entry, held: Holds): string[] {
  const urls = openPulls(entry).map(({ url }) => url);
  if (hasRound(entry)) return urls.filter((url) => !isSpared(entry, url));
  if (!hasUnansweredRound(entry)) return [];
  return urls.filter((url) => !isSpared(entry, url) && entry.roundScope?.unapproved[url] !== undefined && isOwedHold(held[url]));
}

export const isSpared = (entry: Entry, url: string): boolean => entry.roundScope?.spares[url] !== undefined;

const isOwedHold = (hold: Hold | undefined): boolean => hold === undefined || (hold.refused === true && hold.forPerson !== true);

/** Whether the run `entry` is over and what its round or run was for is not answered. PURE. */
export function hasUnansweredRound(entry: Entry): boolean {
  const isOver = entry.phase === "finished" && entry.review !== undefined && entry.talk !== true;
  return isOver && !LIFTING_OUTCOMES.has(entry.outcome?.kind ?? "");
}

/**
 * Whether the hold of `url` for the ticket `key` of the `queue` is not yet to be placed at `now`: nothing has held it before (`hold`, its record, is undefined), the round knows it is not approved, and the round is young. PURE.
 */
export function isTooSoonToHold(queue: Queue, { url, key, hold, now }: RoundPlacement): boolean {
  const entry = queue.entries.find((each) => each.ticket.key === key);
  if (hold !== undefined || entry === undefined || !hasRound(entry)) return false;
  return entry.roundScope?.unapproved[url] !== undefined && now < entry.queuedAt + SHORT_ROUND_MILLISECONDS;
}

/** The pull requests a person holds, on the code host or by hand (`disarm`), or a review or an ask does, by what is `held`, each with its ticket's key. */
function wantedByRecord(held: Holds): [string, string][] {
  return Object.entries(held).flatMap(([url, hold]) => (isForSomeone(hold) || hold.review !== undefined || hold.ask !== undefined ? [[url, hold.key]] : []));
}

/** Whether a hold is a person's or a purpose's, which no round ends: `person` on the code host, `byHand` by `disarm`, or `onPurpose`. PURE. */
export const isForSomeone = ({ person, byHand, onPurpose }: Hold): boolean => person !== undefined || byHand !== undefined || onPurpose !== undefined;

/** The line of a hold on purpose, on a card and in a refusal: its `reason`, and `who` asked for it. PURE. */
export const purposeHoldLine = ({ reason, who }: PurposeHold): string => `Held on purpose: waiting for ${reason} (held by ${who ?? "the run"}). release_pr ends it`;

/** The card's line for a review's hold: `by` asked for changes at `head`, or `by` is null while `head` is reviewed again. PURE. */
export function reviewHoldLine({ head, by }: ReviewHold): string {
  const at = head.slice(0, 7);
  return by === null ? `Kept out of the merge queue while ${at} is reviewed again` : `Taken out of the merge queue: ${by} asked for changes at ${at}. It goes back in once a review approves`;
}

/** Whether a round of the run `entry` is due or under way: a talk session is a person's, not a round. */
export function hasRound(entry: Entry): boolean {
  return entry.phase !== "finished" && entry.review !== undefined && entry.talk !== true && !parksClearOfMerge(entry);
}

/**
 * What to do with the hold on `url` that nothing wants now, placed for the ticket `key`: lift it, drop it from the record, or keep it for a round of the `queue` that has not answered, which no record `forPerson` alone waits on.
 * The label also holds a pull request the queue removed three times, and that hold is the queue record's to lift, on the next push.
 * A closed pull request is not forgotten as a merged one is: one reopened would keep a label nothing knows of (HEY-368).
 */
function unwanted(queue: Queue, url: string, { key, forPerson }: Hold): "lift" | "forget" | "keep" {
  const entry = queue.entries.find((each) => each.ticket.key === key);
  if (entry === undefined) return "lift";
  if (hasMerged(entry, url)) return "forget";
  if (forPerson !== true && isWaitedOn(entry)) return "keep";
  const card = entry.queueHeads?.[url];
  return (card?.holding?.before ?? card)?.step === "held" ? "forget" : "lift";
}

/** Whether a round of the run `entry` has not answered. A hold already placed waits on it even on a pull request the round spares: an earlier round that did not answer may have left it. */
export function isWaitedOn(entry: Entry): boolean {
  if (parksClearOfMerge(entry)) return false;
  return entry.phase !== "finished" || !LIFTING_OUTCOMES.has(entry.outcome?.kind ?? "");
}

/** Whether the pull request at `url` is the run `entry`'s and has merged. */
function hasMerged(entry: Entry, url: string): boolean {
  return entry.pullStates?.[url] === "merged" && pullsOf(entry).some((pull) => pull.url === url);
}
