/** `npm run lint`: ESLint over {@link LINT_TARGETS}, or over the files the caller names, through the keyed cache. A whole lint is run under a lease of the board (`whole-lint.ts`). */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { eslintEntryOf, isEntryScript, LINT_TARGETS, runKeyedEslint } from "./lint-cache.ts";
import { memoryLimit } from "./memory-limit.ts";
import { isOneProcess, leaseWholeLint, lintScope, refuseMixed } from "./whole-lint.ts";
import type { LintFacts, RunLint } from "./whole-lint.types.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Lint as `arguments_` say, and answer the exit status.
 * @param arguments_ the arguments after the script's name
 * @param facts what the run decides from
 * @param run runs ESLint in this process
 */
export async function main(arguments_: readonly string[], facts: LintFacts = {}, run: RunLint = runKeyedEslint): Promise<number> {
  const { env: environment = process.env, limit = memoryLimit, lease } = facts;
  const eslintEntry = eslintEntryOf(root);
  const scope = lintScope({ root, eslintEntry, args: arguments_ });
  if (scope === "mixed") return refuseMixed();
  const isWhole = scope === "whole";
  const leased = isWhole ? await leaseWholeLint("lint", { ...lease, env: environment }) : null;
  return leased ?? run({ root, eslintEntry, targets: isWhole ? LINT_TARGETS : [], extraArgs: arguments_, env: environment, isOneProcess: isWhole && isOneProcess(environment, limit()) }).status;
}

if (isEntryScript(import.meta.url)) process.exit(await main(process.argv.slice(2)));
