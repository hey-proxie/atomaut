import type { treeOfWorkingCopy } from "../src/lib/test-runs/check-stamp.ts";
import type { CheckedRun } from "../src/lib/test-runs/check-stamp.types.ts";
import type { executePlan, planInChild } from "./check-changed-program.ts";
import type { CheckPlan } from "./check-plan.types.ts";
import type { StagedRun } from "./check-stages.types.ts";
import type { publishCaches, seedCaches } from "./warm-caches.ts";

/** The arguments of a run the CLI takes: whether it only plans, and the `--base` and `--fresh` it was given. */
export type CheckArguments = { plan: boolean; base?: string; fresh?: true };

/** What a plan is made with: the base it is made against, and whether it reuses no pass. */
export type PlanOptions = { base?: string; fresh?: true };

/** Where a run is recorded, when it is to be recorded, and the acts that stand for the real ones. */
export interface RunOptions {
  record?: { dir: string; label: string };
  acts?: RunActs;
}

/** What a run does that starts a program, which a test of what the run keeps replaces. */
export interface RunActs {
  plan: typeof planInChild;
  tree: typeof treeOfWorkingCopy;
  execute: typeof executePlan;
  seed: typeof seedCaches;
  publish: typeof publishCaches;
}

/** What one run of the checks is given: the checkout, its plan, the stamp it settles, the time it started, and its options and acts. */
export type ChecksInput = { root: string; plan: CheckPlan; stamp: CheckedRun; at: number; runOptions: RunOptions; acts: RunActs };

/** What a run settles once its stages have ended: the checkout, the plan, the stamp, how each stage ended and the typecheck and lint publish. */
export type SettleInput = { root: string; plan: CheckPlan; stamp: CheckedRun; run: StagedRun; failed: string[]; publish: RunActs["publish"] };

/** The plan's runner and the stamp a run is settled with. */
export type ExecuteBy = { stamp: CheckedRun; execute: RunActs["execute"] };

/** One rstest run: the checkout, the files it runs, its environment and the file descriptor its output goes to. */
export type RstestSpawn = { root: string; files: readonly string[]; env: NodeJS.ProcessEnv; out: number };
