/** The options of `brief`: the comment's optional fields. */
export type BriefOptions = { lines?: string; } & Record<string, unknown>;

/** The read methods a fixture answers, by name. */
export type ReadsByName = Record<string, (query: any) => Promise<any>>;
