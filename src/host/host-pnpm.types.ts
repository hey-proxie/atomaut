import type { existsSync, readFileSync } from "node:fs";

/** Runs a found pnpm program and returns what it prints for `--version`. */
export type PnpmVersionReader = (pnpm: string) => string;

/** The inputs of the pnpm check: the PATH to search, the project this host serves, and the readers and the version check. */
export type PnpmDriftOptions = {
  path?: string; repoRoot: string; read?: typeof readFileSync; exists?: typeof existsSync;
  version?: PnpmVersionReader;
};

/** What running a found pnpm gave: its version, or the error that stopped it. */
export type PnpmVersionRun = { version: string } | { error: unknown };
