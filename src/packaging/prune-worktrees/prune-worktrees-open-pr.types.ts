import type { MemoryRepository } from "../../prune-worktrees/worktree-git-memory.ts";

/** An open pull request as the fake host lists it: its number, its head branch and its labels. */
export type OpenPull = { number: number, headRefName: string, labels?: string[] };

/** The stand-in primary checkout a prune runs over. */
export type Primary = MemoryRepository;

/** Reads the open pull requests whose head is a branch. */
export type OpenPullsReader = (branch: string) => OpenPull[];

/** The option that turns the open-pull-request hold on or off, when a test gives it. */
export type HoldOpenPrOption = { holdOpenPr?: boolean };

/** One read of the open pull requests of a repository, with the number asked for. */
export type PullListRead = { repo: string, limit: number };

/** The result of running work with its stderr kept, and that stderr's text. */
export type StderrCapture<T> = { result: T; stderr: string };

/** The function that gives a process's stderr back to where it was. */
export type StderrRestore = () => void;

/** The `write` of a stream, as a test swaps it. */
export type WriteHolder = { write: unknown };

/** A piece of async work that gives back a value when it is awaited. */
export type PendingWork<T> = () => Promise<T>;
