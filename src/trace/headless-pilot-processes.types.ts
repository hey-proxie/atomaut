import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";

/** How the next `claude` run ends: its subtype, whether the Acceptance passes, and its exit status. */
export type Play = { subtype: string; accept: "pass" | "fail"; exit: number };

/** One start the in-memory process stand-in was asked to make: the command, its arguments and its options. */
export type Started = { command: string; args: string[]; options: SpawnSyncOptionsWithStringEncoding };

/** The one `claude` that exists, where it leaves its transcript and how the next run ends. */
export type ProcessesGiven = { claudeBin: string; configDir: string; play: () => Play };

/** One `claude` run's inputs: the config directory, the worktree it runs in and how it ends. */
export type ClaudeRunGiven = { configDir: string; cwd: string; play: Play };
