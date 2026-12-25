import type { ConfigView, QueueView } from "../api/types.ts";

/** The options of the dialog a test opens: the board's config, and the queue's view. */
export type DialogOverOptions = Readonly<{ config?: ConfigView; queue?: Partial<QueueView> }>;
