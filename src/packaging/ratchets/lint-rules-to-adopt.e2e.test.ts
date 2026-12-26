/**
 * `lint-rules-to-adopt.json` may only lose rules against its real base, so that a rule once adopted stays on. The other checks of the list are in `lint-rules-to-adopt.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { resolveBase } from "../../lib/test-runs/pin-ratchet.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const LIST = "lint-rules-to-adopt.json";
const toAdopt: string[] = JSON.parse(readFileSync(new URL(`../../../${LIST}`, import.meta.url), "utf8"));

/** The rules `list` names that `earlier` did not: what a change added, which nothing excuses. */
const addedTo = (list: readonly string[], earlier: readonly string[]): string[] => list.filter((rule) => !earlier.includes(rule));

/** The list at the commit this change merges into, or null where that commit has none or cannot be read. */
function listAtBase(): string[] | null {
  const base = resolveBase(ROOT, process.env);
  if ("unreadable" in base) return null;
  const git = (arguments_: string[]): string => execFileSync("git", ["-C", ROOT, ...arguments_], { encoding: "utf8", env: sandboxGitEnvironment() });
  return git(["ls-tree", "--name-only", base.ref, "--", LIST]).trim() === "" ? null : JSON.parse(git(["show", `${base.ref}:${LIST}`]));
}

test("no rule is added to the list of rules to adopt", () => {
  assert.deepEqual(addedTo(toAdopt, listAtBase() ?? toAdopt), [], `a rule was added to ${LIST}: fix what it reports instead`);
  assert.deepEqual(addedTo(["a", "b"], ["a"]), ["b"], "an added rule is seen");
});
