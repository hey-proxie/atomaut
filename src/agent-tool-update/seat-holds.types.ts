import type { Tool } from "./index.types.ts";

/** The seat listing, the clock and the sleep a move waits through. */
export type SeatDependencies = { working: () => string[] | null; now: () => number; sleep: (ms: number) => void };

/** The bounds and the seats a move waits for: the run's own session, the seats let finish, and how long and how often to wait. */
export type SeatWait = { session: string | null, letFinish: string[], waitMs: number, pollMs: number };

/** One reading of the seats: `done` with the refusal (`null` when the move may run), or `false` when a named seat is still mid-turn. */
export type SeatStep = { done: true, refusal: string | null } | { done: false };

/** What one reading of the seat listing is given: the seams, the tools to move, the bounds, and the deadline. */
export type JudgeSeatsOptions = { dependencies: SeatDependencies; toMove: readonly Tool[]; wait: SeatWait; deadline: number };
