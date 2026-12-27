/** What a `find` command says it walks: its paths, and the depth that bounds them when it gives one. */
export type FindRead = Readonly<{ paths: readonly string[]; depth: string | undefined }>;

/** What has been read of a command so far. */
export type Reading = Readonly<{ paths: string[]; depths: string[] }>;
