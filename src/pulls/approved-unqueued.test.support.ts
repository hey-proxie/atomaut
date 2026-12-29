import type { PostResult, PostSeen } from "./approved-unqueued.types.ts";

/** What `result` says of the comment, whichever way the post went: a field it does not have reads `undefined`. */
export const seenOf = (result: PostResult): PostSeen => result;
