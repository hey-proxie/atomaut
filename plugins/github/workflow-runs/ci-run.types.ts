/** A job `gh` lists in a run's answer, as far as the job's own fields are read. */
export type ListedCiJob = { name?: unknown; status?: unknown; conclusion?: unknown; startedAt?: unknown; completedAt?: unknown; steps?: unknown; url?: unknown };

/** The steps and address of a listed job. */
export type ListedJobSteps = { steps?: unknown; url?: unknown };

/** The repository, run and artifact name that a run's artifacts are listed for. */
export type RunArtifactsAsk = Readonly<{ repository: string; runId: number; name: string }>;

/** An entry of an artifact listing that says when it was created and whether it has expired. */
export type ListedArtifactEntry = { created_at?: unknown; expired?: unknown };

/** A run's repository and id. */
export type RunAddress = Readonly<{ repository: string; runId: number }>;

/** An artifact of a listing, with when it was created and whether it has expired. */
export type ListedArtifact = { created_at: string; expired: boolean };

/** Reads the text GitHub printed. */
export type TextOf = () => string;
