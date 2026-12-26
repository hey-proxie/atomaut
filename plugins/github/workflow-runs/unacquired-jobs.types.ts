/** A job as `gh run view --json jobs` lists it, as far as this reads it. */
export type ListedJob = Readonly<{ databaseId?: unknown; steps?: unknown }> | null;

/** What a job was created with: when, and the labels it asked a runner to have. */
export type CreatedJob = Readonly<{ createdAt: string | null; labels: readonly string[] }>;

/** The run whose jobs are read: its repository, id and the jobs as listed. */
export type UnstartedAsk = Readonly<{ repository: string; runId: number; listed: readonly ListedJob[] }>;

/** Reads whether a job's annotations say no runner took it: undefined when they cannot be read. */
export type AnnotationRead = (jobId: number) => Promise<boolean | undefined>;

/** An annotation answer kept under its key. */
export type KeptAnswer = Readonly<{ key: string; answer: boolean }>;

/** A job list kept under its key, by job id. */
export type KeptJobList = Readonly<{ key: string; created: ReadonlyMap<number, CreatedJob> }>;

/** An entry of a run's job list, as the list gives it: its id, when it was created and its labels. */
export type ListedJobCreation = { id: number; created_at?: unknown; labels?: unknown };

/** The creation time and labels of an entry of a run's job list. */
export type ListedJobLabels = { created_at?: unknown; labels?: unknown };
