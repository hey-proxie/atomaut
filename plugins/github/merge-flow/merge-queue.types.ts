import type { AsyncGh, Gh } from "../index.types.ts";

/** One run of a merge group as far as the board reads it. */
export type GroupRun = { id: number; html_url: string; conclusion?: unknown };

/** The run whose jobs are read: only its id is needed to name them. */
export type JobsRun = { id: number };

/** One step of a job as GitHub's answer gives it: the board names the first step that failed. */
export type JobStep = { name?: unknown; conclusion?: unknown; number?: unknown };

/** What says whether a pull request can still merge by itself, and the id it is dequeued by. */
export type ArmState = { id: string; autoMergeRequest?: unknown; mergeQueueEntry?: unknown };

/** The repository (`owner/name`) and number of a pull request, as the hold addresses it. */
export type ChangeAddress = { repository: string; number: number };

/** What {@link isLabelChangeConfirmed} is asked besides the address: the change, the check of the labels it leaves and the runner. */
export type HoldChange = { change: (repository: string, number: number) => void; asked: (labels: readonly string[]) => boolean; gh: Gh };

/** What {@link isLabelChangeConfirmedAsync} is asked besides the address: the change, the check of the labels it leaves and the async runner. */
export type AsyncHoldChange = { change: (repository: string, number: number) => Promise<void>; asked: (labels: readonly string[]) => boolean; gh: AsyncGh };

/** What a test's stub `gh` starts from and how GitHub answers the hold: the refusal, the starting state and whether a change leaves it where it was. */
export type HoldStubOptions = { refuse?: (arguments_: string[]) => string | null; armed?: boolean; queued?: boolean; stays?: boolean };

/** What a test's stub `gh` answers the run read and the jobs read with, each defaulting to GitHub's answer. */
export type GhAnswers = { runs?: unknown; jobs?: unknown };
