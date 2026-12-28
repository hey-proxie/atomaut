/** The files of a made-up checkout, by path. */
export type Files = Readonly<Record<string, string>>;

/** The test files each run of a made-up runner was given, in order. */
export type Runs = () => string[];
