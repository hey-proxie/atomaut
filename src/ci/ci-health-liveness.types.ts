/** a cron slot in UTC; weekday 0 is Sunday */
export type Slot = { minute: number, hour: number, weekday: number };
/** A scheduled run of the workflow, as the code host gives it. */
export type Run = { id: number, event: string, created_at: string, conclusion: string | null, status?: string };
/** one tracker's repository to look in; `key` is the tracker's (#4080), absent for a flag-named one */
export type Declared = { repo: string, workflow: string, issue: number, key?: string };
/** The verdict of one tracker's week: what was read, when the slot was, and what the report says. */
export type Reading = { verdict: string, slotAt: string | null, graceEndsAt: string | null, heading: string | null, runId: number | null, detail: string };
/** The trackers the project declares, or the refusal that stands in for them. */
export type DeclaredTrackers = { declared: Declared[]; } | { refusal: string; };
/** The one tracker a reading is taken of, or the refusal that stands in for it. */
export type DeclaredTracker = { declared: Declared; } | { refusal: string; };
/** One tracker's reading, with the repository it is about. */
export type RepositoryReading = { repo: string; reading: Reading; };
/** One lookup: its value, or the reason it failed. */
export type Attempt<T> = { value: T | null; why: string | null; };
/** The facts the liveness verdict is decided from. */
export type LivenessFacts = {
  now: Date; slot: Slot | null; runs: Run[] | null; comments: string[] | null; workflowState?: string;
  graceHours?: number; unread?: string[];
};
/** The order the gate offers to the product manager about a missing week. */
export type HealthOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };
/** What the reading of a slot with a `schedule` run needs: the run, the slot's times, whether the grace still stands and the comments. */
export type RunCase = { run: Run; slotAt: Date; graceEndsAt: Date; stillInGrace: boolean; comments: string[]; };
/** What the no-run reading needs: the slot's times, the grace, whether it still stands, the comments and the workflow state. */
export type NoRunCase = { slotAt: Date; graceEndsAt: Date; graceHours: number; stillInGrace: boolean; comments: string[]; workflowState: string; };
/** A read that is run to give one value. */
export type ReadThunk<T> = () => T;
/** What the pipeline test reads back of the script's report: its name. */
export type PipelineReport = { name: string };

/** A `tracker` entry as the declaration has it, before its `repo` is checked. */
export type UncheckedTracker = { repo?: unknown; key?: unknown };

/** A `tracker` entry that names its repository. */
export type NamedTracker = UncheckedTracker & { repo: string };

/** The project declaration's parsed text, as far as the workflow and the issue are read from it. */
export type ProjectText = { tracker?: (UncheckedTracker | null)[]; units?: { ciHealthWorkflow?: unknown; ciHealthIssue?: unknown } };
