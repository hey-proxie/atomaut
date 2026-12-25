import type { spawnSync } from "node:child_process";
import type { worthAChild } from "../../messaging/selftest/selftest-state.ts";
import type { RefusalOutcome } from "../index.types.ts";

/** The question whether a messaging self-test run is due, and its answer. */
export type SelftestQuestion = ReturnType<typeof worthAChild>;

/** The finished self-test child, as `spawnSync` returns it. */
export type SelftestChild = ReturnType<typeof spawnSync>;

/** Asks whether a messaging self-test run is due. */
export type SelftestAsker = () => SelftestQuestion;

/** The seams of the self-test step: the spawner of its child, the program it runs, the queue file, the clock and the question. */
export type SelftestStepDependencies = { spawn?: typeof spawnSync; program?: string; queueFile?: string; now?: number; ask?: SelftestAsker; };

/** Whether a run is due, as the question answered it, or the refusal that says the question could not be asked. */
export type AskedSelftest = { asked: SelftestQuestion; } | RefusalOutcome;

/** The finished self-test child, the queue its report is written to, and the clock's reading. */
export type SelftestAnswerGiven = { child: SelftestChild; queueFile: string; now: number; };

/** The JSON line a self-test child prints as its answer: the lines owed to the tick, and the report owed to `ceo`. */
export type SelftestTickAnswer = { lines?: string[]; report?: string | null; };
