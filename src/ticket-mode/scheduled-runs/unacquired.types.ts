import type { WorkflowRunBrief } from "../../plugins/contracts/code-host.ts";
import type { UnacquiredRecord } from "../unacquired-jobs/store.types.ts";

/** A pull request's kept run: the pull request `pull` it is of, its `repository` and its `runId`. */
export type KeptPullRun = Readonly<{ pull: string; repository: string; runId: number }>;

/** Says whether a listed run is still waiting for a machine, so that no fix ticket is asked for it. */
export type RunWaits = (run: WorkflowRunBrief) => boolean;

/** A listed scheduled run to look at for holding, with the repository it is of, and the times (ms) of the runs held, by workflow. */
export type HeldCheck = Readonly<{ repository: string; run: WorkflowRunBrief; held: Map<string, number> }>;

/** The misses of one workflow, oldest first, with their repository and its listed scheduled runs. */
export type WorkflowMisses = Readonly<{ repository: string; misses: readonly UnacquiredRecord[]; runs: readonly WorkflowRunBrief[] }>;
