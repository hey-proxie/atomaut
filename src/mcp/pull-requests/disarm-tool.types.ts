import type { BoardClient } from "../board/board-client.types.ts";

/** What `disarm` needs: the board. */
export type DisarmToolDependencies = Readonly<{ board: BoardClient }>;
