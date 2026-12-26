import type { Tracking } from "./pool-after-merge-move.types.ts";

/** What the judge of a test does with its nth call (from 1): the run it answers with, or a throw. */
export type JudgeAnswer = (call: number) => "keeps" | "gives-up" | "unreadable";

/** How a narrowing test is set up: its tracker, whether the planner runs in a batch, and the judge. */
export type NarrowedOptions = Tracking & Readonly<{ batch?: boolean; judge?: JudgeAnswer; refusedReads?: number; whileJudging?: (stop: () => void) => void }>;
