/** Reads one file's text, given its path. */
export type TextReader = (path: string) => string;

/** The part of a `package.json` that names the version. */
export type PackageVersionFields = { version?: unknown };
