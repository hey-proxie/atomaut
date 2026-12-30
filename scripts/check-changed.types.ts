import type { treeOfWorkingCopy } from "../src/lib/test-runs/check-stamp.ts";
import type { CheckedRun } from "../src/lib/test-runs/check-stamp.types.ts";
import type { CheckPlan } from "./check-changed/check-plan.types.ts";
import type { StagedRun } from "./check-changed/check-stages.types.ts";
import type { planInChild } from "./check-changed/plan-child.ts";
import type { executePlan } from "./check-changed/stages.ts";
import type { publishCaches,seedCaches } from "./check-changed/warm-caches.ts";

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
