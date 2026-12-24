/**
 * Whether a person holds a pull request (HEY-305): one pure rule over its timeline, so every armer that asks it answers alike.
 *
 * Measured 2026-12-22 on #2603: a person made it a draft and took it out of the merge queue, and the work gate marked it ready and queued it again 38 seconds later, so it merged at a head a recorded decision said not to merge.
 *
 * @module
 */
import type { HoldEvent } from "../plugins/contracts/code-host-rows.ts";

/** A person's hold: who made it (null when the code host does not name them), how, and when. */
export type PersonHold = Readonly<{ by: string | null; how: "draft" | "dequeue"; at: string }>;

const LIFTING_EVENTS: ReadonlySet<string> = new Set(["ReadyForReviewEvent", "AddedToMergeQueueEvent"]);
const PUSH_EVENTS: ReadonlySet<string> = new Set(["PullRequestCommit", "HeadRefForcePushedEvent"]);
const DECIDING_REVIEWS: ReadonlySet<string> = new Set(["APPROVED", "CHANGES_REQUESTED"]);

/**
 * PURE. The person's hold on a pull request at `head`, or null when nobody holds it. `events` is its timeline, oldest first, and `own` the board's own accounts.
 * The newest draft or manual dequeue by a person holds it, until a person marks it ready or queues it, or a new commit is reviewed. What the board's own accounts do never lifts it.
 */
export function personHoldOf({ events, head, own }: { events: readonly HoldEvent[]; head: string; own: readonly string[] }): PersonHold | null {
  const startAt = events.findLastIndex((event) => holdingWay(event) !== null && !isOwn(event, own));
  if (startAt === -1) return null;
  const since = events.slice(startAt + 1);
  const liftedByPerson = since.some((event) => LIFTING_EVENTS.has(event.__typename) && !isOwn(event, own));
  if (liftedByPerson || isNewHeadReviewed(since, head)) return null;
  const start = events[startAt];
  return { by: start.actor?.login ?? null, how: holdingWay(start)!, at: start.createdAt ?? "" };
}

const HOW_WORDS: Readonly<Record<PersonHold["how"], string>> = { draft: "made a draft", dequeue: "taken out of the merge queue" };

/** PURE. The line a run's card shows while a person holds its pull request: who (`by`), what they did (`how`) and when (`at`, the time of day in UTC), and what ends it. */
export function personHoldLine({ by, how, at }: PersonHold): string {
  return `Held by ${by ?? "a person GitHub does not name"} (${HOW_WORDS[how]} at ${at.slice(11, 16)} UTC): the board leaves it until a person marks it ready or a new commit is reviewed`;
}

/** PURE. The `hold` in words, for a log line or a refusal: who, how and since when. */
export function personHoldWords(hold: PersonHold): string {
  return `held by ${hold.by ?? "a person the code host does not name"} (${HOW_WORDS[hold.how]} at ${hold.at})`;
}

/** Whether one of `own`, the board's own accounts, made `event`. An actor the code host does not name is a person: an unknown must not merge. */
function isOwn(event: HoldEvent, own: readonly string[]): boolean {
  const login = event.actor?.login;
  return login !== undefined && own.some((each) => accountName(each) === accountName(login));
}

/** The `login` without the spellings of an App's account: `x`, `x[bot]` and `app/x` are one. */
function accountName(login: string): string {
  return login.toLowerCase().replace(/^app\//, "").replace(/\[bot\]$/, "");
}

/** How `event` holds a pull request, or null when it does not. A removal for any reason but `manual` is the queue's own. */
function holdingWay(event: HoldEvent): PersonHold["how"] | null {
  if (event.__typename === "ConvertToDraftEvent") return "draft";
  return event.__typename === "RemovedFromMergeQueueEvent" && event.reason === "manual" ? "dequeue" : null;
}

/** Whether `events`, those after a hold, push a commit and then review `head`. */
function isNewHeadReviewed(events: readonly HoldEvent[], head: string): boolean {
  const pushedAt = events.findIndex((event) => PUSH_EVENTS.has(event.__typename));
  return pushedAt !== -1 && events.slice(pushedAt + 1).some((event) => event.__typename === "PullRequestReview" && DECIDING_REVIEWS.has(event.state ?? "") && event.commit?.oid === head);
}
