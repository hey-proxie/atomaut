/** Which runs are asked for: the newest `limit` of `repository` (`owner/name`), only those `event` started when it is given. */
export type RunsAsk = Readonly<{ repository: string; limit: number; event?: string | undefined }>;

/** The fields of one run of GitHub's answer that the board reads, as they are read: its texts, id, creation time and conclusion. */
export type ReadableRun = Readonly<{ texts: readonly unknown[]; id: unknown; createdAt: number; conclusion: unknown }>;
