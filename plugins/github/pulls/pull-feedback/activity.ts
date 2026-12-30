import type { PullFeedback } from "../../../../src/plugins/contracts/code-host.ts";
import { time } from "../pull-check-reading.ts";
import type { PullNode } from "../pull-snapshot.types.ts";
import type { FeedbackItem } from "./activity.types.ts";
import type { AuthorPredicate } from "./other-authors.types.ts";
import type { Reading } from "./reading.types.ts";

/** A review is feedback when it asks for something: an approval or a dismissed review is not. */
const FEEDBACK_REVIEWS: ReadonlySet<string> = new Set(["COMMENTED", "CHANGES_REQUESTED"]);

export function activityOf(reading: Reading): Pick<PullFeedback, "state" | "feedbackAt" | "authors" | "failing" | "failures" | "failedAt"> {
  const items = feedbackItems(reading.pr, reading.others);
  const failing = reading.red.filter(({ counted }) => counted);
  return {
    state: stateOf(reading.pr),
    feedbackAt: newestOf(items.map(({ at }) => at)),
    authors: [...new Set(items.toSorted((a, b) => (b.at ?? 0) - (a.at ?? 0)).map(({ author }) => author))],
    failing: failing.map(({ name }) => name),
    failures: reading.red.map(({ name, detailsUrl }) => ({ name, detailsUrl })),
    failedAt: newestOf(failing.map(({ at }) => at)),
  };
}

/**
 * The newest of some times, or null when none is known.
 * @param times the times, in milliseconds, or null where one is not known
 */
const newestOf = (times: (number | null)[]): number | null => {
  let newest: number | null = null;
  for (const at of times) if (isNewerTime(at, newest)) newest = at;
  return newest;
};

/**
 * Whether `at` is a time and is later than `than`, where a time that is not known is never later.
 * @param at the time to judge
 * @param than the time it is judged against, or null when none is known yet
 */
const isNewerTime = (at: number | null, than: number | null): boolean => at !== null && (than === null || at > than);

/** The feedback items of `pr`: the reviews that ask for something and the conversation comments of the authors `isOtherAuthor` lets, each with its time and its author's login. */
function feedbackItems(pr: PullNode, isOtherAuthor: AuthorPredicate): FeedbackItem[] {
  const reviews = (pr.reviews?.nodes ?? []).filter((r) => FEEDBACK_REVIEWS.has(String(r.state)) && isOtherAuthor(r.author ?? null))
    .map((r) => ({ at: time(r.submittedAt ?? null), author: r.author?.login ?? "" }));
  const comments = [...(pr.comments?.nodes ?? []), ...(pr.reviewThreads?.nodes ?? []).flatMap((t) => t.comments?.nodes ?? [])]
    .filter((c) => isOtherAuthor(c.author ?? null))
    .map((c) => ({ at: time(c.createdAt ?? null), author: c.author?.login ?? "" }));
  return [...reviews, ...comments];
}

/** The state of `pr` as the board words it: `merged`, `closed`, or `open`. */
function stateOf(pr: PullNode): "merged" | "closed" | "open" {
  return pr.state === "MERGED" ? "merged" : (pr.state === "CLOSED" ? "closed" : "open");
}
