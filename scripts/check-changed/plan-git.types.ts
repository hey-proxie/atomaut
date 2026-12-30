/** What a plan asks of the checkout at `root`. */
export interface PlanGit {
  /** The merge base of the `head` and `other` of `pair` in `root`, or null when there is none. */
  mergeBase(root: string, pair: MergePair): string | null;
  /** The files of `root` that are tracked, deleted or not, and the untracked ones it does not ignore. */
  listedFiles(root: string): string[];
  /** The tracked paths of `root` that differ between `base` and the live tree, a rename as its two halves. */
  changedNames(root: string, base: string): string[];
  /** The files of `root` that git does not track and does not ignore. */
  untracked(root: string): string[];
  /** Which of the `paths` of `at` the commit `rev` of `root` holds. */
  pathsAt(root: string, at: { rev: string; paths: readonly string[] }): string[];
  /** What `path` held at the commit `rev` of `root`. */
  textAt(root: string, rev: string, path: string): string;
}

/** What the bench asks besides. */
export interface BenchGit extends PlanGit {
  /** The commit `ref` names in `root`. */
  commitOf(root: string, ref: string): string;
  /** Whether `ref` names a commit in `root`. */
  isCommit(root: string, ref: string): boolean;
  /** A scratch clone of `root` in the folder `clone`, with nothing checked out. */
  cloneInto(root: string, clone: string): void;
  /** Check the commit `head` out in `clone`. */
  checkoutDetached(clone: string, head: string): void;
  /** The commits on the first-parent line of `base` in `root`, newest first. */
  firstParentLine(root: string, base: string): string[];
  /** The merges on the first-parent line of `range` in `root` since its `commit`, up to its `base`, oldest first. */
  mergesSince(root: string, range: { commit: string; base: string }): string[];
  /** `count` merges on the first-parent line of the `base` of `range` in `root`, newest first, after `skip` of them. */
  merges(root: string, range: { base: string; count: number; skip: number }): string[];
  /** The paths that differ between the commits `from` and `to` of `root`, a rename as its two halves. */
  namesBetween(root: string, from: string, to: string): string[];
}

/** The two commits or refs a merge base is taken between: the `head` and the `other` one. */
export type MergePair = { head: string; other: string };
