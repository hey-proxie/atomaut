import type { BoardClient } from "../board/board-client.types.ts";

/** What `pair_code` needs: the board, which names the page's address; the page, which mints the code; and the clock its `expiresAt` is read against. */
export type PairDependencies = Readonly<{ board: BoardClient; page: BoardClient; now: () => number }>;

/** What the page's `POST /api/pair-code` answers: the code, and how many minutes it lasts. */
export type PairCode = Readonly<{ code: string; minutes: number }>;
