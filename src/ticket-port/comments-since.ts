import { delegate } from "../plugins/rows.ts";
export type { CommentRead } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";

export const commentsSince = delegate("commentsSince");
