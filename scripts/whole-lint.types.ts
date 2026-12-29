import type { LeasedStart } from "../src/suite-slots/leased-start.types.ts";
import type { LintRun } from "./lint-cache.types.ts";
import type { TypedLintCommand } from "./typed-lint.types.ts";

/** A lint over the whole tree, by the script that runs it. */
export type WholeLint = "lint" | "lint:types";

/** What a lint script decides from: the caller's environment, the bytes its command may use (null for no limit), and how a lease is asked (the rest of `startLeased`'s request, a test's). */
export type LintFacts = Readonly<{
  env?: NodeJS.ProcessEnv;
  limit?: () => number | null;
  lease?: Omit<LeasedStart, "name" | "env">;
}>;

/** What tells which words of a lint script's arguments name files: the checkout they are resolved against, the ESLint whose options they are read with, and the arguments. */
export type LintWords = Readonly<{ root: string; eslintEntry: string; args: readonly string[] }>;

/** ESLint's own options, as far as they are used here: parsing answers in `_` the words that are no option and no option's value. */
export type CreateEslintOptions = () => { parse: (words: readonly string[], settings: { slice: number }) => { _: string[] } };

/** Runs ESLint for `npm run lint` and answers its exit status. */
export type RunLint = (lint: LintRun) => { status: number };

/** Runs ESLint for `lint:types` and answers its exit status. */
export type RunTypedLint = (command: TypedLintCommand) => number;

/** How the typed ESLint is run: what it lints, whether in one process, and the caller's arguments and environment. */
export type TypedRun = Readonly<{ targets: readonly string[]; isAlone: boolean; args: readonly string[]; env: NodeJS.ProcessEnv }>;
