import type { HeldPr } from "./host-reads.types.ts";

/** A take that displaces the holders before it: the pull request, the session, who is displaced, and the labels already removed. */
export type TakeAfterDisplacing = { pr: HeldPr; session: string; displaces: string[]; removed: string[]; };

/** A take that displaced some holders and then failed to add its own label: the labels removed so far, and the error. */
export type PartialTake = { pr: HeldPr; session: string; removed: string[]; error: unknown; };
