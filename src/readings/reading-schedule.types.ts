/** A declared reading: its number and the instant it is due. */
export type Reading = { n: number; at: string };
/** A comment as the schedule reads it: its body, when it has one. */
export type CommentWithBody = { body?: string | null };
/** The inputs of finding the next reading still to post: the row's body and its comments. */
export type NextNotBeforeInput = { body: string | null | undefined; comments: readonly CommentWithBody[] | null | undefined };
