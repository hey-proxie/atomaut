import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";

/** A watched pull request: its address, the code host's read of it, and the record the run holds for it. */
export type Watched = Readonly<{ url: string; read: PullFeedback; known: QueueHead | undefined }>;
