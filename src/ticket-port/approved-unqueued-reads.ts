import { delegates } from "../plugins/rows.ts";
export type { KeyedComment, RestReview } from "../plugins/contracts/code-host-rows.ts";

export const { keyedCommentsOf, postRowComment, createRow, editComment, reviewsOf, mergedWindowOf, openPullFieldsOf: openPullsOf } = delegates("keyedCommentsOf", "postRowComment", "createRow", "editComment", "reviewsOf", "mergedWindowOf", "openPullFieldsOf");
