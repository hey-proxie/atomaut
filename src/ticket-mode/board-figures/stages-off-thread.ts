// @ts-check
/**
 * The retro's answer from the board's own files, read and worked out on a thread of its own (HEY-497): the record of runs and the logs are read whole and the figures computed from them, which the board's thread
 * must not stop for.
 */
import { join } from "node:path";

import { threadAnswer } from "../../lib/thread-answer.ts";
import type { RetroAnswer } from "../retro-figures/figures.types.ts";
import type { StagesAsk } from "./flow-figures.types.ts";

/**
 * The answer for `ask`, worked out by `stages-thread.ts`.
 * @param ask the state directory, the repositories and the period
 */
export const ownAnswerOffThread = (ask: StagesAsk): Promise<RetroAnswer> => threadAnswer(join(import.meta.dirname, "stages-thread.ts"), ask);
