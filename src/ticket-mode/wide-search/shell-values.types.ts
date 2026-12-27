/** The values of each variable set so far; undefined for one the text does not give. */
export type Variables = Map<string, readonly string[] | undefined>;

/** What a text is filled in from. */
export type Filling = Readonly<{ home: string; cwd: readonly string[] | undefined; variables: Variables }>;
