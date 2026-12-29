import type { CiJob, CiRun, WorkflowRunBrief } from "../../plugins/contracts/code-host.ts";
import type { UnacquiredRecord } from "../unacquired-jobs/store.types.ts";

/** Says whether a listed run is still waiting for a machine, so that no fix ticket is asked for it. */
export type RunWaits = (run: WorkflowRunBrief) => boolean;

/** A listed scheduled run to look at for holding, with the repository it is of, and the times (ms) of the runs held, by workflow. */
export type HeldCheck = Readonly<{ repository: string; run: WorkflowRunBrief; held: Map<string, number> }>;

/** The misses of one workflow, oldest first, with their repository and its listed scheduled runs. */
export type WorkflowMisses = Readonly<{ repository: string; misses: readonly UnacquiredRecord[]; runs: readonly WorkflowRunBrief[] }>;

/** How a test seeds a run: its attempt, its jobs and what is laid over it. */
export type Seeded = Readonly<{ attempt?: number; jobs?: readonly CiJob[]; over?: Partial<CiRun> }>;

/** A newer run of a test that settles no miss: how it is listed, the jobs it is read as (null for one that cannot be read), and whether its workflow is listed as red. */
export type Unsettling = Readonly<{ name: string; conclusion: string | null; jobs: readonly CiJob[] | null; red: boolean }>;

/** How a test's newest attempt of a missed run stands: what is laid over the run and over its job. */
export type Unsettled = Readonly<{ name: string; over: Partial<CiRun>; job: Partial<CiJob> }>;
