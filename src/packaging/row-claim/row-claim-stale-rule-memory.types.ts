/** One commit of the in-memory rule repository: its sha, its parent and the files it holds, by path. */
export type MemoryCommit = { sha: string; parent: MemoryCommit | null; files: ReadonlyMap<string, string> };

/** The git operations the stale-rule guard is tested against: a root, commits, refs, a detached head and tags. */
export type RuleRepository = {
  root: string;
  commit: (path: string, text: string) => string;
  setRef: (ref: string, sha: string) => void;
  detach: (sha: string) => void;
  tag: (sha: string, name: string) => void;
  run: (arguments_: string[]) => string;
};

/** The mutable state behind one in-memory rule repository: its commits, its refs and its head. */
export type MemoryRepositoryState = { commits: Map<string, MemoryCommit>; refs: Map<string, string>; head: string | null };
