import type { Cleanup, GitRunner } from "./index.types.ts";

/** A throwaway git repository with a real `origin/main`, and the runner that works in it. */
export type SyntheticRepository = { repo: string; run: GitRunner; cleanup: Cleanup };

/** A repository and the runner that works in it. */
export type RepositoryRunner = { repo: string; run: GitRunner };

/** A file to commit into a repository: its path, its text and the commit message. */
export type CommitFileSpec = { file: string; text: string; message: string };

/** A branch to create from `origin/main`, and the file it changes. */
export type BranchSpec = { run: GitRunner; repo: string; name: string; path: string };
