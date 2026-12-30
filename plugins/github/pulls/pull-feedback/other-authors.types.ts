import type { Authored } from "../../account-match.types.ts";

/** The author of a review or comment as GitHub gives it, or null for a deleted account. */
export type Login = NonNullable<Authored["author"]> | null;

/** Whether an author's review or comment is one that counts. */
export type AuthorPredicate = (author: Login) => boolean;
