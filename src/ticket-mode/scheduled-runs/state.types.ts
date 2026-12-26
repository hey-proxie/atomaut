/**
 * A workflow whose newest scheduled run failed: its `name`, the run that opened this red spell (`episodeRun`, created at `since`), the newest failed scheduled run (`scheduledRun`, created at `scheduledAt`), the failed run its error
 * lines are of (`shownRun`), and those lines: the first one, or null when none could be read, and the last ones.
 */
export type RedWorkflow = Readonly<{ name: string; episodeRun: number; since: number; scheduledRun: number; scheduledAt: number; shownRun: number; firstError: string | null; errorLines: readonly string[] }>;

/** A red workflow that a run other than a scheduled one passed: the failed scheduled run, still the newest of its schedule, is not reported again. */
export type ClearedWorkflow = Readonly<{ clearedRun: number; clearedAt: number }>;

/** What is remembered of one workflow: a red one, or one a later run cleared. */
export type WorkflowRecord = RedWorkflow | ClearedWorkflow;

/** One repository: when its scheduled runs were last listed (ms), when its red workflows were last checked, and its workflows by path. */
export type RepositoryRecord = Readonly<{ listedAt: number; checkedAt?: number; workflows: Readonly<Record<string, WorkflowRecord>> }>;

/** The whole record of the scheduled runs that failed, by repository (`owner/name`). */
export type ScheduledRunsRecord = Readonly<Record<string, RepositoryRecord>>;

/** A red workflow found in the record, with the repository and the workflow's file path it is of. */
export type RedWorkflowEntry = Readonly<{ repository: string; path: string; red: RedWorkflow }>;
