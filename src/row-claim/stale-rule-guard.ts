/**
 * A leaf module: it imports `node:` builtins and the local leaves named below, nothing from a package. A package specifier here would die with ERR_MODULE_NOT_FOUND before `pnpm install`, because `row-claim.ts` is reachable from a pre-install entry; `pre-install-import-graph.test.ts` proves it.
 */

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { StaleRuleOptions } from "./stale-rule-guard.types.ts";
import { checkoutRefusal } from "./stale-rule-guard/checkout-copy.ts";
import { installedLayoutOf, installedStaleReason } from "./stale-rule-guard/installed-copy.ts";

/**
 * The refusal, or `null` when this checkout's copy of the rule is the one the host can run. Policy changes by merge, so a checkout that has not moved keeps enforcing the previous rule, silently. The refusal fires only when the diff touches the files the verdict is computed from, since a checkout behind on documentation still holds the current rule.
 *
 *   `files` is for tests: a real list, never a stub of git. `compare` is the installed layout's GitHub question, injectable for the same reason. `log` is where a
 *   claim let through on unreleased rule files says so (stderr by default).
 * @param given the caller's options, all optional
 * @param given.repoRoot the checkout to ask about, by default the one this module lives in
 * @param given.entry the `row-claim.ts` to read the rules from
 * @param given.run reads git's output, for tests
 * @param given.files the rule files, for tests
 * @param given.compare the installed layout's question for GitHub, supplied by the caller since this guard is a leaf and spawns no `gh`
 * @param given.log where a claim let through on unreleased rule files says so
 */
export function staleRuleReason({ repoRoot, entry, run, files, compare, log = logToStderr }: StaleRuleOptions = {}): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const ruleEntry = ruleEntryOf(entry, here);
  const installed = installedLayoutOf(ruleEntry);
  if (repoRoot === undefined && files === undefined && installed.installed) {
    return installedStaleReason({ entry: ruleEntry, sha: installed.sha, packageRoot: (installed.packageRoot as string), compare });
  }
  return checkoutRefusal({ here, repoRoot, ruleEntry, run, files, log });
}

/**
 * The entry `row-claim.ts` the guard reads rules from: the one the caller named, or this module's own neighbour.
 * @param entry the entry the caller named, or `undefined`
 * @param here this module's directory
 */
function ruleEntryOf(entry: string | undefined, here: string): string {
  return entry ?? resolve(here, "..", "row-claim.ts");
}

const logToStderr = (line: string) => { process.stderr.write(`${line}\n`); };
