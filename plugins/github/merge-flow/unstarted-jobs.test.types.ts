/** Each job's annotations answer, by job id. */
export type Annotations = Record<string, unknown>;

/** What the test's `gh` answers: the group's runs, each run's jobs and each job's annotations. */
export type Answers = Readonly<{ runs?: unknown[]; jobs?: Record<number, unknown>; annotations?: Annotations }>;
