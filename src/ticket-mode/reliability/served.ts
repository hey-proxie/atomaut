// @ts-check
import { figuresOf } from "../board-thread.ts";
import type { ThreadBoard } from "../board-thread.types.ts";
import type { HealthView } from "../health-route.types.ts";
import type { HealthFigures } from "../instance-health/health-figures.types.ts";

/** What the pool reads: the figures as they are now, or null before the reader is pointed at a board. */
export type ServedFigures = Readonly<{ read: () => HealthFigures | null; pointAt: (board: Pick<ThreadBoard, "pool">, health: () => HealthView, startedAt: number) => void }>;

/**
 * A reader of the served figures that answers null until it is pointed at a board. The pool is made inside the board, so its reader is pointed at the board once the board is made.
 * @param now the clock that gives the time in ms, Date.now by default
 */
export function servedFigures(now: () => number = Date.now): ServedFigures {
  let source: (() => HealthFigures | null) | null = null;
  return { read: () => source?.() ?? null, pointAt: (board, health, startedAt) => { source = () => figuresOf(board, health(), { at: now(), startedAt }); } };
}
