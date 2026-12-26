/** A stand-in for a fake or a declaration the tests build by hand, past the types the code under test declares. */
export type Untyped = any;

/** Counts a repository's merged change as the DORA reading does: 1 when the change is counted, 0 when it is not. */
export type ReleaseCounter = (repository: Untyped, paths: string[]) => number;

/** The repository and the counter one docs-only release assertion reads. */
export type ReleaseCase = { repo: Untyped; countedFor: ReleaseCounter };
