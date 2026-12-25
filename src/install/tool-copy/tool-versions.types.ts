/** Reads the text of a file at `path`, as `package.json` is read; a test replaces it. */
export type FileReader = (path: string) => string;

/** The fields of a `package.json` that the version is read from. */
export type PackageManifest = { version?: unknown };
