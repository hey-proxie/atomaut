import type { BoardClient } from "./board-client.types.ts";

/** What the pull request re-run tools need: the board. */
export type PullRerunToolDependencies = Readonly<{ board: BoardClient }>;
