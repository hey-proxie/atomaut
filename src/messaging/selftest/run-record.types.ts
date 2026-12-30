import type { SelftestPaths, SelftestState } from "./selftest-state.types.ts";

/** The outcome of a judged verdict, as the finish step reads it. */
export type VerdictSummary = { result: string; stage: string | null; detail: string; };

/** What the finish step is given: the files, the state, the verdict and the update it was for. */
export type FinishInput = { paths: SelftestPaths; state: SelftestState; current: string; verdict: VerdictSummary; at: number; updateId: number; lead: string; };

/** What the state is updated with after a run: the release it was for, its verdict, and when it finished. */
export type AfterRunInput = { version: string; verdict: VerdictSummary; at: number; };

/** The result of a state update after a run: the new state, and the report owed when there is one. */
export type AfterRunOutcome = { state: SelftestState; report: string | null; };
