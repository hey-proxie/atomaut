/** A check that says whether a path exists. */
export type PathCheck = (candidatePath: string) => boolean;

/** A lookup that finds a command name on PATH, and returns the path it resolves to. */
export type NameLookup = (name: string) => string;

/** The stand-ins for the environment the Chrome binary is looked for in, for tests. */
export type ChromeDependencies = { env?: NodeJS.ProcessEnv; exists?: PathCheck; which?: NameLookup; };
