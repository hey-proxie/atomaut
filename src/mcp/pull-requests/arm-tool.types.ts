import type { BoardClient } from "../board/board-client.types.ts";

/** What `arm` needs: the board, and a wait between its reads of the pull request. */
export type ArmToolDependencies = Readonly<{ board: BoardClient; sleep: (ms: number) => Promise<void> }>;

/** Where the pull request stood at the last read after the ask. */
export type Reached = "queued" | "merged" | "armed" | "neither";
