/**
 * `npm run lint:types`: ESLint with the rules that read types (`eslint.types.config.ts`) over the source folders, or over the files the caller names. No cache: what a typed rule reports can change when
 * another file does. A whole lint is run under a lease of the board (`whole-lint.ts`).
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { eslintEntryOf, isEntryScript } from "./lint-cache.ts";
import { memoryLimit } from "./memory-limit.ts";
import { TYPED_LINT_CONFIG } from "./typed-lint.ts";
import type { TypedLintCommand } from "./typed-lint.types.ts";
import { isOneProcess, leaseWholeLint, lintScope, refuseMixed } from "./whole-lint.ts";
import type { LintFacts, RunTypedLint, TypedRun } from "./whole-lint.types.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** What a whole typed lint covers. */
export const TYPED_TARGETS = ["src", "plugins", "scripts", "ui", "eslint.config.ts"] as const;

/** What Node gets for a whole typed lint in one process, before the caller's own `NODE_OPTIONS`, which wins: under a memory limit Node cuts its default heap to about 2 GB, and the program does not fit. */
const HEAP = "--max-old-space-size=5120";

const runInherited = ({ command, args, cwd, env }: TypedLintCommand): number => spawnSync(command, args, { cwd, env, stdio: "inherit" }).status ?? 1;

/**
 * Lint as `arguments_` say, and answer the exit status.
 * @param arguments_ the arguments after the script's name
 * @param facts what the run decides from
 * @param run runs ESLint
 */
export async function main(arguments_: readonly string[], facts: LintFacts = {}, run: RunTypedLint = runInherited): Promise<number> {
  const { env: environment = process.env, limit = memoryLimit, lease } = facts;
  const scope = lintScope({ root, eslintEntry: eslintEntryOf(root), args: arguments_ });
  if (scope === "mixed") return refuseMixed();
  const isWhole = scope === "whole";
  const leased = isWhole ? await leaseWholeLint("lint:types", { ...lease, env: environment }) : null;
  if (leased !== null) return leased;
  const isSingleProcess = isWhole && isOneProcess(environment, limit());
  return run(typedCommand({ targets: isWhole ? TYPED_TARGETS : [], isSingleProcess, args: arguments_, env: environment }));
}

function typedCommand({ targets, isSingleProcess, args, env }: TypedRun): TypedLintCommand {
  const heap = isSingleProcess ? { NODE_OPTIONS: [HEAP, env.NODE_OPTIONS].filter(Boolean).join(" ") } : {};
  return {
    command: process.execPath,
    args: [eslintEntryOf(root), "--no-config-lookup", "--config", TYPED_LINT_CONFIG, "--concurrency", isSingleProcess ? "off" : "2", ...targets, ...args],
    cwd: root,
    env: { ...env, TSESTREE_SINGLE_RUN: "true", ...heap },
  };
}

if (isEntryScript(import.meta.url)) process.exit(await main(process.argv.slice(2)));
