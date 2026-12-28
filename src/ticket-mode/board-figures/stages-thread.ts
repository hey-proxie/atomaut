// @ts-check
/** The thread `stages-off-thread.ts` starts: it answers what it is given with the retro's figures from the board's own files, and ends. */
import { parentPort, workerData } from "node:worker_threads";

import { retroAnswer } from "../retro-figures/figures.ts";
import { readOwnSources } from "../retro-figures/sources.ts";
import type { StagesAsk } from "./flow-figures.types.ts";

const { stateDir, repositories, period } = workerData as StagesAsk;

parentPort!.postMessage(retroAnswer(await readOwnSources({ stateDir, repositories }), period));
