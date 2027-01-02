/**
 * The skills' figures read on a thread of its own: the transcripts of a week are hundreds of files, read whole, which the board's thread must not stop for.
 */
import { join } from "node:path";

import { threadAnswer } from "../../../lib/thread-answer.ts";
import type { Week, WeekAsk } from "./week.types.ts";

/**
 * The figures for `ask`, worked out by `week-thread.ts`.
 * @param ask the transcripts folder, the time read from and what is kept
 */
export const skillWeekOffThread = (ask: WeekAsk): Promise<Week> => threadAnswer(join(import.meta.dirname, "week-thread.ts"), ask);
