// @ts-check
/**
 * Whether the board has been told to stop (HEY-410). The service manager signals every process of the instance, so the board's `tailscale`, `gh` and `git` children end with it: once stopping, a loop starts no new outside call, and what it
 * logs of the calls it lost is no error.
 */
import { levelLine } from "../../lib/level-line.ts";

let stopping = false;

/** Marks this process's board as stopping. The server's signal handler calls it, and nothing takes it back. */
export const markBoardStopping = (): void => { stopping = true; };

export const isBoardStopping = (): boolean => stopping;

/**
 * `items`, one at a time, ending before the next one once the board is stopping.
 * @param items what a loop goes over
 */
export function* untilStop<Item>(items: Iterable<Item>): Generator<Item> {
  for (const item of items) {
    if (stopping) return;
    yield item;
  }
}

/** The level a line states at its end. */
export const STATED_LEVEL = / level=(info|warn|warning|error)$/;

/** `line` as the board logs it: while it stops, it ends ` level=info`, in place of any level it stated, since the call that failed may be one the stop cut. */
export const stopLine = (line: string): string => (stopping ? levelLine(line.replace(STATED_LEVEL, ""), "info") : line);

/**
 * For a test: runs `body` on a stopping board, and takes the mark back when it ends.
 * @param body what runs while the board is stopping
 */
export function duringBoardStop<Answer>(body: () => Answer | Promise<Answer>): Promise<Answer> {
  return takingStopBack(() => {
    markBoardStopping();
    return body();
  });
}

/**
 * For a test whose `body` stops the board part way: takes the mark back when it ends.
 * @param body what runs, and may mark the board as stopping
 */
export async function takingStopBack<Answer>(body: () => Answer | Promise<Answer>): Promise<Answer> {
  try {
    return await body();
  } finally {
    stopping = false;
  }
}
