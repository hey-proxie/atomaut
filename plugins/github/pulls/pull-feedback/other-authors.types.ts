import type { Authored } from "../../written-by.types.ts";

/** The author of a review or comment as GitHub gives it. */
export type Login = NonNullable<Authored["author"]>;

/** Whether an author's review or comment is one that counts. */
export type AuthorPredicate = (author: Login | null) => boolean;
