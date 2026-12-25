/** The options of a PDF edition: the output path given on the command line, if any, and whether it is released. */
export type PdfEditionOptions = { outFlag: string | undefined; release: boolean; };

/** A check that says whether a path exists. */
export type PathCheck = (candidatePath: string) => boolean;

/** A lookup that finds a command name on PATH, and returns the path it resolves to. */
export type NameLookup = (name: string) => string;

/** The stand-ins for the environment the Chrome binary is looked for in, for tests. */
export type ChromeDependencies = { env?: NodeJS.ProcessEnv; exists?: PathCheck; which?: NameLookup; };

/** An error whose message, when it has one, can be read off it. */
export type MessageCarrier = { message?: string };
