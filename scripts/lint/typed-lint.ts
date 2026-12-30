/**
 * The `lint:types` stage of `check:changed`: CI's run of the rules that read types (`npm run lint:types`, `eslint.types.config.ts`), over the changed files alone.
 *
 * Such a rule asks TypeScript for a type, so ESLint reads the whole program of `tsconfig.lint.json` and reports on the files it is given. A report in a file the change does not touch is left to CI.
 * No cache: what a typed rule reports can change when another file does.
 */
import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { join } from "node:path";

import type { InlineStage, Stage } from "../check-changed/check-stages.types.ts";
import { eslintEntryOf } from "./lint-cache.ts";
import type { TypedLintCommand, TypedLintInput } from "./typed-lint.types.ts";

/** The config of the typed run, which `lint-types.ts`, `package.json`'s `lint:types` script, names too. */
export const TYPED_LINT_CONFIG = "eslint.types.config.ts";

/** The files `lint:types` covers: the sources under the folders it names, and `eslint.config.ts`. */
const TYPED_SOURCE = /^(?:(?:src|plugins|scripts|ui)\/.*\.(?:ts|mts|cts|tsx)|eslint\.config\.ts)$/;

/** A file whose change can move a typed report in a file the change does not touch. */
const TYPED_INPUT = /(?:^|\/)(?:eslint(?:\.types)?\.config\.ts|tsconfig[^/]*\.json|package\.json|pnpm-lock\.yaml)$/;

/** What Node gets before the caller's own `NODE_OPTIONS`, which wins: under a command's memory limit Node cuts its default heap to about 2 GB, and the program does not fit. */
const HEAP = "--max-old-space-size=4096";

/**
 * The line of the plan that counts the files of the typed lint.
 * @param root the checkout the files are in
 * @param changed the files the change touches, relative to `root`
 */
export function describeTypedLint(root: string, changed: readonly string[]): string {
  const count = typedLintFiles(root, changed).length;
  const line = `lint:types: ${count} changed file${count === 1 ? "" : "s"}`;
  return changed.some((file) => TYPED_INPUT.test(file)) ? `${line} (an input of the typed rules changed: CI lints the whole tree with them)` : line;
}

/**
 * The changed files the typed run covers that are still on disk.
 * @param root the checkout the files are in
 * @param changed the files the change touches, relative to `root`
 */
export function typedLintFiles(root: string, changed: readonly string[]): string[] {
  return changed.filter((file) => TYPED_SOURCE.test(file) && statSync(join(root, file), { throwIfNoEntry: false })?.isFile() === true);
}

/**
 * The stage: ESLint with {@link TYPED_LINT_CONFIG} over the changed files. It runs here, so that it starts only once the stages it waits for have ended: it takes about 2.4 GB, which does not fit
 * beside `tsc` or a whole-tree lint in a worker command's memory. With no file it covers there is nothing to run, and nothing to wait for.
 *
 * It lints the `changed` files of the checkout at `root`, waits for the stages named in `after`, and hands ESLint the caller's `environment`.
 */
export function typedLintStage({ root, changed, after, environment = process.env }: TypedLintInput): Stage {
  const files = typedLintFiles(root, changed);
  const stage: Omit<InlineStage, "run" | "after"> = { kind: "inline", name: "lint:types" };
  if (files.length === 0) return { ...stage, run: () => 0 };
  const program = typedLintCommand(root, files, environment);
  return { ...stage, after, run: (out) => runTo(program, out) };
}

/**
 * The program, arguments and environment of the typed lint.
 * @param root the checkout to lint
 * @param files the files to report on
 * @param environment the caller's environment
 */
export function typedLintCommand(root: string, files: readonly string[], environment: NodeJS.ProcessEnv): TypedLintCommand {
  const arguments_ = [eslintEntryOf(root), "--no-config-lookup", "--config", TYPED_LINT_CONFIG, "--concurrency", "off", "--no-warn-ignored", "--no-error-on-unmatched-pattern", ...files];
  const environment_ = { ...environment, TSESTREE_SINGLE_RUN: "true", NODE_OPTIONS: [HEAP, environment.NODE_OPTIONS].filter(Boolean).join(" ") };
  return { command: process.execPath, args: arguments_, cwd: root, env: environment_ };
}

/**
 * Run a program and answer its exit status: 1 when it was killed or could not start.
 * @param program what to run
 * @param out the file descriptor its output goes to
 */
function runTo(program: TypedLintCommand, out: number): number {
  return spawnSync(program.command, program.args, { cwd: program.cwd, env: program.env, stdio: ["ignore", out, out] }).status ?? 1;
}
