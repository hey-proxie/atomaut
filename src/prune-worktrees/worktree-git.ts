/**
 * The questions and acts the prune needs of git, named for what is asked. Answers are parsed facts, never git's text.
 * A read that could not be made has an answer of its own (`"unknown"`, or `null` for the main line), never an empty one: "could not ask" is not "no".
 * `worktree-git-cli.ts` asks git, `worktree-git-memory.ts` stands in for it in tests, and `worktree-git-contract-fixture.ts` holds both to the same answers.
 */

export type { MergeStatus, StatusEntry, WorktreeEntry } from "../lib/git/worktree-git.types.ts";
export type { WorktreeGit } from "./index.types.ts";
