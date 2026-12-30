import type { QueueFailureJob } from "../../../src/plugins/contracts/code-host/merge-queue.types.ts";
import type { AsyncGh } from "../index.types.ts";
import type { JobStep } from "./merge-queue/failed-jobs.types.ts";

/** A job of a run as GitHub's answer lists it, as far as whether it ever started is read from it. */
export type ListedQueueJob = Readonly<{ id?: unknown; name?: unknown; conclusion?: unknown; steps?: readonly (JobStep & Readonly<{ status?: unknown }>)[] }>;

/** The repository (`owner/name`) a run's jobs are in, the run, and the `gh` their annotations are read with. */
export type AnnotatedRun = Readonly<{ repository: string; runId: number; gh: AsyncGh }>;

/** An annotation of a job, as GitHub's answer gives it. */
export type JobAnnotation = Readonly<{ annotation_level?: unknown; message?: unknown }>;

/** The failed jobs of one run, and whether its list was cut short. */
export type RunJobs = Readonly<{ jobs: readonly QueueFailureJob[]; cut: boolean }>;

/** A run's jobs answer. */
export type JobsAnswer = Readonly<{ jobs: readonly ListedQueueJob[] }>;
