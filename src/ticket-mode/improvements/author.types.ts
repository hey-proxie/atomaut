import type { ExecResult } from "../../plugins/manifest.ts";
import type { RankedProblem } from "./rank.types.ts";

/** What the model is asked about: the problem, the text of its daily lesson when it is one, the ranked days, and the brief's source. */
export type QuestionAsk = Readonly<{ problem: RankedProblem; lesson: string | null; days: number; brief: string }>;

/** One question: the prompt, the empty folder the run starts in, and the most it may spend. */
export type AuthorAsk = Readonly<{ prompt: string; cwd: string; maxUsd: number }>;

/** What asks the model: the host's headless `claude`, or a test's stand-in. */
export type Author = (ask: AuthorAsk) => Promise<ExecResult>;

/** The passage a model would add, after which sentence of the brief, and what it expects of it. */
export type Draft = Readonly<{ after: string; add: string; hypothesis: string }>;

/** The field of a run's result that says what it cost. */
export type Billed = Readonly<{ total_cost_usd?: unknown }>;

/** An answer, and whether the run spent nothing. */
export type Asking = Answered & Readonly<{ isUnspent: boolean }>;

/** What one run answered: the draft, null when it cannot be read, and what the run cost, null when it did not say. */
export type Answered = Readonly<{ draft: Draft | null; costUsd: number | null }>;
