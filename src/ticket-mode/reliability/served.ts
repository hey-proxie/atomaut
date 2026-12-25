// @ts-check
import { figuresOf } from "../board-thread.ts";
import type { Clock, FigureSource, ServedFigures } from "./served.types.ts";

/**
 * A reader of the served figures that answers null until it is pointed at a board. The pool is made inside the board, so its reader is pointed at the board once the board is made.
 * @param now the clock that gives the time in ms, Date.now by default
 */
export function servedFigures(now: Clock = Date.now): ServedFigures {
  let source: FigureSource | null = null;
  return { read: () => source?.() ?? null, pointAt: (board, health, startedAt) => { source = () => figuresOf(board, health(), { at: now(), startedAt }); } };
}
