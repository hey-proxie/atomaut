import type { BoardClient } from "../board/board-client.types.ts";

/** What `budget` needs: the board. */
export type BudgetDependencies = Readonly<{ board: BoardClient }>;
