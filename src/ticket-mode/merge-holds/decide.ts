/**
 * Which pull requests the board holds out of the merge queue, for a round or for a person (HEY-305): pure over the queue and what the board already holds.
 *
 * A run parked on a person keeps them held too (HEY-404, `ask.ts`).
 * A run with a round queued or running keeps its open pull requests held, so none merges at the head the round is to change. That hold is lifted by a round that answered (`reviewed` or `ready-pr`), or by the ticket leaving the queue: a round
 * that crashed, was stopped or handed back to a person has not answered what it was for. A pull request a person holds stays held whatever the queue says, until the watch of the person's holds (`person.ts`) reads that hold lifted.
 *
 * @module
 */
import type { PersonHold } from "../../holds/person-hold.ts";
import { openPulls, pullsOf } from "../board-view/view-types-and-filters.ts";
import type { AnswersFile } from "../session-asks/session-answers.ts";
import { LIFTING_OUTCOMES, parksClearOfMerge, withAsks, type AskHold } from "./ask.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";

/**
 * A hold the board asked for, or is to ask for: the ticket it is for, and when. `refused` marks one that is not known to be on the code host whole, whose label may be on: it is asked for again, and lifted like any other, and `why` is what the
 * code host said when it refused. `person` is the person's hold on the pull request, and `forPerson` marks a record no round wanted, which goes once the person's hold does.
 * `byHand` (HEY-368) is a hold `disarm` placed: only `arm` ends it, or the pull request merging or closing, so no round, commit or review lifts it.
 * `review` (HEY-371) is a review's reason to hold it, which `review.ts` records and ends. `ask` (HEY-404) is a parked run's, which `ask.ts` records and ends.
 */
export type Hold = Readonly<{ key: string; since: number; refused?: true; why?: string; person?: PersonHold; forPerson?: true; byHand?: HandHold; review?: ReviewHold; ask?: AskHold }>;

/** Why a review holds a pull request: who asked for changes at `head`, or `by` null while `head` is being reviewed again. */
export type ReviewHold = Readonly<{ head: string; by: string | null }>;

/** A hold `disarm` placed: who it was named for (null when nobody was named), and when (ISO). */
export type HandHold = Readonly<{ who: string | null; at: string }>;

/** The holds, by the pull request's address. */
export type Holds = Readonly<Record<string, Hold>>;

/** What a pass changes: the holds to place, those to lift on the code host, those to drop from the record with no call, those a round now wants that were a person's alone, and those whose `ask` is to be recorded or ended. */
export type HoldChanges = Readonly<{ place: readonly { url: string; key: string }[]; lift: readonly string[]; forget: readonly string[]; claim: readonly string[]; asks: readonly string[] }>;

/** The difference between the holds the `queue`, the people and the asks the session has not answered by `answers` want and those the board has `recorded`. */
export function holdChanges(queue: Queue, recorded: Holds, answers: AnswersFile): HoldChanges {
  const held = withAsks(recorded, queue, answers);
  const asks = Object.keys(held).filter((url) => JSON.stringify(held[url].ask) !== JSON.stringify(recorded[url]?.ask));
  const forRounds = wantedByRounds(queue);
  const wanted = new Map([...wantedByRecord(held), ...forRounds]);
  const rest = Object.entries(held).filter(([url]) => !wanted.has(url)).map(([url, hold]) => ({ url, act: unwanted(queue, url, hold) }));
  const urlsTo = (act: "lift" | "forget"): string[] => rest.filter((each) => each.act === act).map(({ url }) => url);
  const place = [...wanted].filter(([url]) => recorded[url] === undefined || held[url]?.refused === true).map(([url, key]) => ({ url, key }));
  return { place, lift: urlsTo("lift"), forget: urlsTo("forget"), claim: [...forRounds.keys()].filter((url) => recorded[url]?.forPerson === true), asks };
}

/** The pull requests of the `queue` that are to be held for a round, each with its ticket's key. */
function wantedByRounds(queue: Queue): ReadonlyMap<string, string> {
  return new Map(queue.entries.filter(hasRound).flatMap((entry) => openPulls(entry).map(({ url }) => [url, entry.ticket.key] as const)));
}

/** The pull requests a person holds, on the code host or by hand (`disarm`), or a review or an ask does, by what is `held`, each with its ticket's key. */
function wantedByRecord(held: Holds): [string, string][] {
  return Object.entries(held).flatMap(([url, hold]) => (isForSomeone(hold) || hold.review !== undefined || hold.ask !== undefined ? [[url, hold.key]] : []));
}

/** Whether a hold is a person's: `person` on the code host, or `byHand` by `disarm`. PURE. */
export const isForSomeone = ({ person, byHand }: Hold): boolean => person !== undefined || byHand !== undefined;

/** The card's line for a review's hold: `by` asked for changes at `head`, or `by` is null while `head` is reviewed again. PURE. */
export function reviewHoldLine({ head, by }: ReviewHold): string {
  const at = head.slice(0, 7);
  return by === null ? `Kept out of the merge queue while ${at} is reviewed again` : `Taken out of the merge queue: ${by} asked for changes at ${at}. It goes back in once a review approves`;
}

/** Whether a round of the run `entry` is due or under way: a talk session is a person's, not a round. */
function hasRound(entry: Entry): boolean {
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
  const roundUnanswered = !parksClearOfMerge(entry) && (entry.phase !== "finished" || !LIFTING_OUTCOMES.has(entry.outcome?.kind ?? ""));
  if (forPerson !== true && roundUnanswered) return "keep";
  const card = entry.queueHeads?.[url];
  return (card?.holding?.before ?? card)?.step === "held" ? "forget" : "lift";
}

/** Whether the pull request at `url` is the run `entry`'s and has merged. */
function hasMerged(entry: Entry, url: string): boolean {
  return entry.pullStates?.[url] === "merged" && pullsOf(entry).some((pull) => pull.url === url);
}
