import type { ClaimGit } from "./claim-git-memory.test.support.types.ts";

/** A git, run as `git(cwd, ...commandArguments)`, that returns what it printed and throws where git would fail. */
export type Git = (cwd: string, ...commandArguments: string[]) => string;

/** One side of the contract: its git, its scratch folder (the clone is `checkout` in it), and what stands for the things that happen elsewhere. */
export type Side = { git: Git; root: string; memory?: ClaimGit };

/** A command asked in the clone, one asked in a folder beside it, a file written, or something that happens outside git's commands. */
export type Step = string[] | { in: string; args: string[] } | { write: string; text: string } | { named: string; happens: (side: Side) => void };

/** What a command answers in a folder: its output, or its exit status. */
export type Answer = (folder: string, commandArguments: string[]) => string;

/** The exit status of a git that failed, when the error carries one. */
export type GitFailure = { status?: number };
