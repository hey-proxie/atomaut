import type { LeasedStart } from "../../src/suite-slots/leased-start.types.ts";
import type { LintRun } from "./lint-cache.types.ts";
import type { TypedLintCommand } from "./typed-lint.types.ts";

/** A lint over the whole tree, by the script that runs it. */
export type WholeLint = "lint" | "lint:types";

/** What a lint script decides from: the caller's environment, the bytes its command may use (null for no limit), and how a lease is asked (the rest of `startLeased`'s request, a test's). */
export type LintFacts = Readonly<{
  env?: NodeJS.ProcessEnv;
  limit?: () => number | null;
  cgroup?: CgroupText;
  lease?: Omit<LeasedStart, "name" | "env">;
}>;

/** What tells which words of a lint script's arguments name files: the checkout they are resolved against, the ESLint whose options they are read with, and the arguments. */
export type LintWords = Readonly<{ root: string; eslintEntry: string; args: readonly string[] }>;

/**
 * What a lint script's arguments ask for: the `whole` tree; the arguments `as-given` and nothing added (named files, or a flag that lints no file of the tree); or a `mixed` lint, of a named file beside a folder or a pattern.
 */
export type LintScope = "whole" | "as-given" | "mixed";

/** What ESLint reads of the words after its name: in `_` those that are no option and no option's value, and the flags that lint no file of the tree. */
export type ParsedWords = { _: string[]; help?: boolean; version?: boolean; envInfo?: boolean; stdin?: boolean; printConfig?: string };

/** ESLint's own options, as far as they are used here. */
export type CreateEslintOptions = () => { parse: (words: readonly string[], settings: { slice: number }) => ParsedWords };

/** Runs ESLint for `npm run lint` and answers its exit status. */
export type RunLint = (lint: LintRun) => { status: number };

/** Runs ESLint for `lint:types` and answers its exit status. */
export type RunTypedLint = (command: TypedLintCommand) => number;

/** How the typed ESLint is run: what it lints, whether in one process, and the caller's arguments and environment. */
export type TypedRun = Readonly<{ targets: readonly string[]; isSingleProcess: boolean; args: readonly string[]; env: NodeJS.ProcessEnv }>;

/** The text of the caller's `/proc/<pid>/cgroup`, empty when it cannot be read. */
export type CgroupText = () => string;
