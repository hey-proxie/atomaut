/** The thread `week-off-thread.ts` starts: it answers what it is given with the skills' figures, and ends. */
import { parentPort, workerData } from "node:worker_threads";

import { present } from "../../../lib/present.ts";
import { skillWeekOf } from "./week.ts";
import type { WeekAsk } from "./week.types.ts";

present(parentPort, "the port to the thread that started this").postMessage(skillWeekOf(workerData as WeekAsk));
