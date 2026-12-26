import type { GitSandbox } from "@hey-proxie/toolchain/lib/git-sandbox";

/** The seams of a sandbox removal: how it is removed, how often, how long it must hold, and where a survivor is reported. */
export interface RemovalPlan {
  /** Removes one directory once; a transient refusal is run again. */
  remove?: (directory: string) => void;
  /** How many times the whole removal is run. */
  attempts?: number;
  /** The pause between two runs, in milliseconds. */
  pauseMs?: number;
  /** How long a removed directory must stay removed, in milliseconds. */
  settleMs?: number;
  /** Where the account of a survivor goes. */
  report?: (line: string) => void;
}

/** The settings and the refusals gathered while a sandbox directory is removed in rounds. */
export type RemovalRounds = { remove: (directory: string) => void; attempts: number; pauseMs: number; settleMs: number; refusals: string[] };

/** The settings of one removal, without the number of rounds. */
export type RemovalStep = { remove: (directory: string) => void; settleMs: number; refusals: string[] };

/** A removal that a late writer undoes: the removal function and how many times it has been called. */
export type LateWriter = { remove: (directory: string) => void; removals: () => number };

/** The part of a workflow file that a test reads: its concurrency group and whether a newer run cancels an older one. */
export type SandboxWorkflow = { concurrency?: { group?: string; "cancel-in-progress"?: boolean } };

/** The test body that a sandbox is handed to run in. */
export type SandboxBody<T> = (sandbox: GitSandbox) => T;

/** The options of `withGitSandbox`: the folder the sandbox is made in, and how its removal runs. */
export type GitSandboxOptions = { root?: string; plan?: RemovalPlan };

/** The removal of one sandbox directory, as a single attempt. */
export type RemoveDirectory = (directory: string) => void;
