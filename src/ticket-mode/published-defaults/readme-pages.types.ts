// @ts-check
/** Tells whether a path, from the package's root, names a file or folder that exists. */
export type PathCheck = (path: string) => boolean;

/** The part of `package.json` the test reads: the entries it ships. */
export type PackageFiles = { files: string[] };
