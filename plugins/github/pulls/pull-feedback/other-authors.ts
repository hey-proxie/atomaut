import { isWrittenByNamed } from "../../written-by.ts";
import type { AuthorPredicate, Login } from "./other-authors.types.ts";
import type { FeedbackAsk } from "./reading.types.ts";

/**
 * The author test of the feedback: an author that has a login and is none of the accounts the ask leaves out.
 * @param ask what is asked: the account left out, the accounts left out too, and the policy
 */
export const othersOf = (ask: FeedbackAsk): AuthorPredicate => (author: Login | null): boolean => isOtherThan(author, [ask.self, ...ask.alsoIgnore]);

/** Whether `author` has a login and is none of the accounts `leftOut`, an App under either of GitHub's spellings. */
export const isOtherThan = (author: Login | null, leftOut: readonly string[]): boolean => author?.login !== undefined && !isWrittenByNamed({ author }, leftOut);
