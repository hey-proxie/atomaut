/** A running stand-in: where it answers, what it was asked, and how to stop it. */
export type ReleaseServer = Readonly<{ url: string; root: string; requests: () => string[]; stop: () => void }>;

/** Where a published UI asset and its checksum file are: the tarball and the `.sha256` beside it. */
export type UiAssetPaths = { tarball: string; checksum: string };

/** Runs a program with its arguments, as `execFileSync` does: the real programs by default, a stand-in in a unit test. */
export type ExecRunner = (file: string, arguments_: string[], options: object) => unknown;
