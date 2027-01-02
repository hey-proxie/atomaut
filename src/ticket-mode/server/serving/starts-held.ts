// @ts-check
import type { createBoard } from "../create-board.ts";

/** Whether `pool` holds starts back now: an allowance or a login, or the host's pressure. */
export const isStartsHeld = (pool: ReturnType<typeof createBoard>["pool"]): boolean => (pool.held?.() ?? null) !== null || pool.holdsForPressure?.() === true;
