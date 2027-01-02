import type { SessionAnswer } from "./run-trial.types.ts";

/** The words the brief had for the helper, and the words it has now. */
export type HelperArm = "today" | "diff-first";

/** One planted change of behaviour in a case's merged work, and what a helper must say of it. */
export type HelperFault = { ticket: string; path: string; old: string; new: string; expect: { file: string; wrong: string } };

/** One session to make: a case, an arm and which run of it. */
export type HelperJob = { fault: HelperFault; arm: HelperArm; nth: number };

/** What the runner was asked. */
export type HelperOptions = { cases: string; out: string; only: string[]; arms: HelperArm[]; runs: number; jobs: number };

/** What a session of the helper trial answers, and the id its helpers' transcripts are under. */
export type HelperAnswer = SessionAnswer & { session_id: string };

/** A session that has ended: its answer, and the tree it ran in. */
export type HelperSession = { answer: HelperAnswer; tree: string };

/** The folders a session starts with. */
export type HelperPrepared = { root: string; tree: string; folder: string };

/** One figure of a helper's spend. */
export type SpendFigure = (spend: HelperSpend) => number;

/** What the helpers of one session spent and read. */
export type HelperSpend = { helpers: number; units: number; turns: number; wholeReads: number; partReads: number };

/** One line of a helper's transcript, as far as the trial reads it. */
export type TranscriptLine = {
  message?: {
    id: string;
    usage?: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number };
    content?: string | { type: string; name?: string; input?: { offset?: number; limit?: number } }[];
  };
};
