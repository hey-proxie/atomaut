import type { Results } from "../../ticket-eval/results.types.ts";

/** One evaluation: the two commits in `repo`, the cases, the plan file, the folder the results go in, and the most a live one may spend, null for a simulated one. */
export type EvaluationAsk = Readonly<{ repo: string; base: string; candidate: string; cases: readonly string[]; hypothesis: string; plan: string; folder: string; maxUsd: number | null }>;

export type Evaluated = Readonly<{ results: Results; isCancelled: boolean }>;

/** What runs an evaluation: the host's, or a test's stand-in. */
export type Evaluator = Readonly<{
  /** Why no evaluation can be run, asked before anything is made, or null. */
  refusal: (isLive: boolean) => string | null;
  run: (ask: EvaluationAsk) => Promise<Evaluated>;
}>;

/** Why no sandbox can be made on this machine, or null. */
export type SandboxCheck = () => string | null;
