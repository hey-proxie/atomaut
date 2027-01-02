import type { QueueHead } from "../../board-view/queue-head.types.ts";

/** A release whose decision stands under `heading`, and the hold after removals it ends, if any. */
export type Decided = Readonly<{ heading: string; removed: QueueHead | undefined }>;

/** A refusal with its status. */
export type StatusRefusal = Readonly<{ status: number; error: string }>;
