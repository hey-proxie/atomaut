/** The name and email a commit is by. */
export type Identity = { name?: string; email?: string };

/** One commit of the in-memory git: what it is, what it is made of, and who made it when. */
export type Commit = { sha: string; parents: string[]; files: Record<string, string>; message: string; by: Identity; time: number };

/** A worktree stands on a branch, or on a commit when it is detached. */
export type Head = { branch: string } | { sha: string };

/** A merge that stopped on a conflict: the commit being merged, and the files not yet resolved. */
export type Merging = { other: string; message: string; unmerged: Set<string> };

/** What one repository of the in-memory git holds: its commits, refs, origin, trees and the settings a command reads. */
export type State = {
  root: string; commits: Map<string, Commit>; branches: Map<string, string>; origin: Map<string, string>; tracking: Map<string, string>; trees: Map<string, Head>;
  refs: Map<string, string>; fetched: Map<string, string>; merging: Map<string, Merging>; staged: Map<string, Map<string, string | undefined>>;
  defaultBranch: string; clonedDefault: string; url: string;
  /** Who a commit is by when no `-c user.name` says: `null` is a machine with no git identity. */
  identity: Identity | null;
  /** What `origin` says when it refuses a push or cannot be reached; `null` while it does neither. */
  refusal: string | null; lost: boolean;
};
