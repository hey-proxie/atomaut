// @ts-check
/** The types of `command-guard.ts`: what the guard is given, and what it answers. */
import type { CopyComparison } from "../tool-copy/index.types.ts";

/** The command the guard checks, with the copy and the installed tool it compares against. */
export type Guarded = Readonly<{ command: string; argv: readonly string[]; copyRoot: string; tool: string; binDir: string; compare: (copyRoot: string) => CopyComparison }>;

/** The guard's answer: the arguments to run with, or the refusal to print. */
export type GuardOutcome = { run: string[] } | { refusal: string };
