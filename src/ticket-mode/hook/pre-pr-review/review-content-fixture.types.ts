import type { HookResult } from "../refusal.types.ts";

/** Where a copy of the run is. */
export type Paths = Readonly<{ ticket: string; checkout: string }>;

/** A run as a test drives it: its checkout, and the calls a worker makes there. */
export type ReviewedRun = Readonly<{
  checkout: string;
  git: (...commandArguments: string[]) => string;
  commit: (message: string) => void;
  publishMain: () => void;
  review: () => HookResult;
  bash: (command: string) => HookResult;
  write: (path: string, lines: readonly string[]) => void;
}>;
