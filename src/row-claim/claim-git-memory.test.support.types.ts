import type { Identity } from "./claim-git-memory-state.test.support.types.ts";

/** How a commit made on `origin` is written: its message, the branch it starts from when it is new, and who makes it. */
export type RemoteCommitOptions = { message?: string; from?: string; by?: Identity };

/** What happens to a clone's `origin` from somewhere else, and to the machine it is on. */
export type Remote = {
  /** Commits `files` on top of `origin`'s `branch`, as another clone pushes it; a branch not yet there starts at `from`. Returns the commit. */
  commit: (branch: string, files: Record<string, string>, options?: RemoteCommitOptions) => string;
  /** The commit `origin`'s `branch` is at, or `undefined`. */
  head: (branch: string) => string | undefined;
  /** Makes `branch` the one `origin`'s HEAD names. The clone's own `origin/HEAD` does not move. */
  setDefault: (branch: string) => void;
  /** Refuses every push from now on, saying `words`, as a hook of the remote does. */
  refuse: (words: string) => void;
  /** Leaves the machine with no git identity of its own. */
  forgetIdentity: () => void;
};

/** The in-memory git a claim is given: clones, mirrors, an `origin` to read and write, and the commands it runs. */
export type ClaimGit = {
  /** Makes a clone at `directory` with `files` committed on `main` and pushed to its `origin`. */
  clone: (directory: string, files: Record<string, string>) => void;
  /** Makes a bare copy at `directory` of the repository that holds `source`: its commits, branches and tags, with `url` as where it came from. */
  mirror: (source: string, directory: string, url: string) => void;
  /** The `origin` of the clone that holds `folder`. */
  remote: (folder: string) => Remote;
  /** What `git <args>` prints in `cwd`; it throws with git's exit status where git would fail. */
  git: (cwd: string, ...commandArguments: string[]) => string;
  /** `git` as a claim's `run` runs it, in `cwd` unless the arguments name a folder with `-C`. */
  run: (cwd: string) => (command: string, commandArguments: string[]) => string;
};

/** The branch a commit is made on `origin` for, and the files the commit changes. */
export type OriginCommit = { branch: string; files: Record<string, string> };
