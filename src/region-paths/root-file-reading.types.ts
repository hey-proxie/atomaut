/** A git ref the root listing is read from: the remote's main branch, or the checkout's own HEAD. */
export type RootRef = "origin/main" | "HEAD";

/** The files at the root of the repository, and the ref they were read from (`null` when nothing answered). */
export type RootFileReading = { files: Set<string>, source: RootRef | null };

/** The root files of one ref, and that ref. */
export type RefReading = { files: Set<string>; source: RootRef };

/** Lists the root entries of a repository at a ref, as `git ls-tree` prints them, and throws where git would fail. */
export type RootListing = (repository: string, ref: string) => string;

/** The options of `rootFilesOnMain`: the repository to read instead of the default tree. */
export type RootFilesOptions = { repoRoot?: string; };

/** The listing in force, and the root-files reading memoised from it (`null` until one is read). */
export type RootReaders = { listing: RootListing; reading: RootFileReading | null };
