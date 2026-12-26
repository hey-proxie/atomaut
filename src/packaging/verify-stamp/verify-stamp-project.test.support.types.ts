import type { VerifyReading } from "../../specs/verify-stamp.ts";

/** The settings a stamp is written with over the default: the body it is for, the steps it names, or its body hash. */
export type StampOver = { body?: string, steps?: Record<string, string>, bodyHash?: string };

/** The stamp `verify` writes: the head it is for, whether the tree was dirty, the hash of its body, and each step's outcome. */
export type Stamp = { head: string, dirty: boolean, bodyHash: string, steps: Record<string, { status: string, ms: number }> };

/** A project the verify-stamp tests open: its checkout and author trees, and the git, head, commit and stamp operations of each. */
export type StampProject = {
  checkout: string;
  author: string;
  commit: (message: string) => string;
  head: () => string;
  stamp: (head: string, over?: StampOver) => void;
  git: (commandArguments: string[]) => string;
  read: (given: { dir: string, body: string }) => VerifyReading;
};

/** What a fixture project's `package.json` declares: whether it has a `verify` script. */
export type Manifest = { declares: boolean };

/** The in-memory project's trees: each folder's head, and each folder's stamp. */
export type Memory = { heads: Map<string, string>, stamps: Map<string, Stamp> };

/** The `verify` command the in-memory project runs, and the folder it runs in. */
export type VerifyCommand = { command: string, cwd: string };
