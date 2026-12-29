import type { ChangeRef } from "../../contracts/code-host.ts";

/** A review request a fake host keeps: the change and the reviewer asked. */
export type ReviewRequest = { ref: ChangeRef; reviewer: string };
