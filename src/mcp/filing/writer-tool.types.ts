import type { BoardClient } from "../board/board-client.types.ts";

/** What the tool needs: the board. */
export type WriterToolDependencies = Readonly<{ board: BoardClient }>;

/** The request the board queued, which names its id. */
export type QueuedRequest = Readonly<{ id: string }>;
