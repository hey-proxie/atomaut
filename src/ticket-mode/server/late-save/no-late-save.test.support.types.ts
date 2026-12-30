import type { createBoard } from "../../server.ts";

/** What a fixture's board is read for: its queue's store. */
type MadeBoard = Pick<ReturnType<typeof createBoard>, "store">;

/** Makes a board as a fixture's tests do. */
export type BoardMaker = () => Promise<MadeBoard> | MadeBoard;

/** The timer functions a test stands in for. */
export type Timers = Pick<typeof globalThis, "setTimeout" | "clearTimeout">;
