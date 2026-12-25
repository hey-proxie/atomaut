import type { ExecResult } from "../../plugins/manifest.ts";
import type { OutcomeRecord } from "../outcomes/outcome-record.ts";
import type { RunEvent } from "../queue/run-log.ts";
import type { RetroDependencies } from "./retro-job.types.ts";
export type Board = { deps: RetroDependencies; prompts: string[]; said: string[]; dir: string; at: { now: number } };

/** What a test board is built with: its outcome records, its run log, the reply the model gives, and whether the retro is on. */
export type BoardOptions = { records?: OutcomeRecord[]; runLog?: Record<string, RunEvent[]>; reply?: unknown | ((prompt: string) => ExecResult); on?: boolean };

/** A test's stand-in model: it answers a prompt with an exec result. */
export type PromptReply = (prompt: string) => ExecResult;

/** A lesson a test writes, with how many days ago it was confirmed and the runs it cites. */
export type LessonSpec = { id: string; text: string; confirmedDaysAgo: number; runs?: readonly string[] };
