import type { Gh } from "../index.types.ts";

/** What posting the comment after a close is asked: the text and the runner the call goes through. */
export type CommentPost = { comment: string; gh: Gh };
