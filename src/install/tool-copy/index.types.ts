import type { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";

/** Whether one commit comes before another. `unknown` is git lacking a commit or not running, which is not the same as `not-ancestor`. */
export type Ancestry = "ancestor" | "not-ancestor" | "unknown";

/** A commit and the ancestor that is asked of it, each named as git names it. */
export type AncestryPair = Readonly<{ ancestor: string; commit: string }>;

/**
 * What a comparison of two copies asks git. Null is git not answering with a name: there is none, or it could not be asked.
 * `tool-copy-git-memory.test.support.ts` answers the same from memory, and `tool-copy-git.e2e.test.ts` holds the two to one list of cases.
 */
export type CopyGit = Readonly<{
  /** The tag that names exactly the commit checked out in `root`. */
  exactTag: (root: string) => string | null;
  /** The first {@link SHORT_SHA} digits, or more where git needs them, of the commit checked out in `root`. */
  shortHead: (root: string) => string | null;
  /** The commit `revision` names in the repository at `repo`. */
  commitOf: (repository: string, revision: string) => string | null;
  /** Whether `ancestor` of `pair` comes before its `commit` in the repository at `repo`, or is it. */
  ancestry: (repository: string, pair: AncestryPair) => Ancestry;
}>;

/** The repository each folder is, and the names of the tags among its refs. A folder that is not among them is no checkout. */
export type CopyRepositories = Readonly<{ at: Map<string, MemoryRepository>; tags: Set<string> }>;

/** What a copy was compared with, and how it came out. `copy` and `installed` are display versions (`v0.276.0`, `main@1a2b3c4`). */
export type CopyComparison =
  | Readonly<{ kind: "installed" }>
  | Readonly<{ kind: "no-install" }>
  | Readonly<{ kind: "newer-or-same" | "older"; copy: string; installed: string }>
  | Readonly<{ kind: "unknown"; copy: string; installed: string; reason: string; fix: string }>;

/** The three things a comparison asks of the machine; a test injects each, so no git runs. */
export type CopySeams = Readonly<{
  /** The real path of `path`, or null when it does not resolve. */
  realpath: (path: string) => string | null;
  /** What git is asked. */
  git: CopyGit;
  /** The version a checkout's `package.json` says (`v0.2.0`), or null. */
  packageVersion: (root: string) => string | null;
}>;

/** The history with its install, a checkout at each of `old` and `ahead`, one at the tag, a folder that is no checkout, and a checkout of another history. */
export type World = { tool: string; git: CopyGit; old: string; source: string; ahead: string; behind: string; front: string; tagged: string; plain: string; stranger: string };

/** The three commits of a history: `old`, the merge `source`, and `ahead` on main. */
export type HistoryCommits = { old: string; source: string; ahead: string };
