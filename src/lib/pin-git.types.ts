/** A path the live tree differs from a commit in, and git's letter for how (`M`, `A`, `D`). */
export type ChangedPath = Readonly<{ status: string; path: string }>;

/** What the ratchet asks of the repository at `repo`. */
export interface PinGit {
  /** The top level of the repository `directory` is inside. */
  topLevelOf(directory: string): string;
  /**
   * Where `HEAD` of `repository` left `origin/main`.
   * @param repository the repository to ask
   */
  mergeBaseWithOriginMain(repository: string): string;
  /**
   * The commit `ref` names in `repository`.
   * @param repository the repository to ask
   * @param ref the name to resolve
   */
  commitOf(repository: string, ref: string): string;
  /**
   * The tracked paths of `repository` that differ between `ref` and the live tree, committed or not, with a rename as its two halves.
   * @param repository the repository to ask
   * @param ref the commit to compare the live tree with
   */
  changedPaths(repository: string, ref: string): ChangedPath[];
  /**
   * The files of `repository` that git does not track and does not ignore.
   * @param repository the repository to ask
   */
  untracked(repository: string): string[];
  /** Write under the folder `into` what `what` names: the `paths` of its `repo` as they were at its `ref`. */
  extract(into: string, what: { repo: string; ref: string; paths: string[] }): void;
}

/** The repository a case runs on: its folder `directory`, its `base` and `head` commits, and the `git` that answers for it. */
export type World = { directory: string; base: string; head: string; git: PinGit };

/** Makes a fresh `World` for each case. */
export type WorldFactory = () => World;
