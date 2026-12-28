/**
 * `lint-rules-to-adopt.json` may only lose rules against its real base, so that a rule once adopted stays on. The one exception is a change that also moves the lint package to another
 * version, because a new version brings rules the tree has never been held to. The other checks of the list are in `lint-rules-to-adopt.test.ts`.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { resolveBase } from "../../lib/test-runs/pin-ratchet.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const LIST = "lint-rules-to-adopt.json";
const toAdopt: string[] = JSON.parse(readFileSync(new URL(`../../../${LIST}`, import.meta.url), "utf8"));

const PACKAGE = "@hey-proxie/clean-code-lint";

/** The rules `list` names that `earlier` did not: what a change added. */
const addedTo = (list: readonly string[], earlier: readonly string[]): string[] => list.filter((rule) => !earlier.includes(rule));

/** The version of the lint package that `manifest`, the text of a `package.json`, pins. */
const lintPackagePin = (manifest: string): string => JSON.parse(manifest).devDependencies[PACKAGE];

/** Whether this change moves the lint package to another version. */
function upgradesLintPackage(): boolean {
  const manifestAtBase = textAtBase("package.json");
  return manifestAtBase !== null && lintPackagePin(manifestAtBase) !== lintPackagePin(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
}

/** The text of `path` at the commit this change merges into, or null where that commit has no such file or cannot be read. */
function textAtBase(path: string): string | null {
  const base = resolveBase(ROOT, process.env);
  if ("unreadable" in base) return null;
  const git = (arguments_: string[]): string => execFileSync("git", ["-C", ROOT, ...arguments_], { encoding: "utf8", env: sandboxGitEnvironment() });
  return git(["ls-tree", "--name-only", base.ref, "--", path]).trim() === "" ? null : git(["show", `${base.ref}:${path}`]);
}

test("no rule is added to the list of rules to adopt, unless the lint package is upgraded", () => {
  const listAtBase = textAtBase(LIST);
  const added = listAtBase === null ? [] : addedTo(toAdopt, JSON.parse(listAtBase));
  assert.ok(added.length === 0 || upgradesLintPackage(), `added to ${LIST} without an upgrade of ${PACKAGE}: ${added.join(", ")}. Fix what they report instead`);
});

test("an added rule and another version of the package are seen", () => {
  assert.deepEqual(addedTo(["a", "b"], ["a"]), ["b"]);
  assert.equal(lintPackagePin(JSON.stringify({ devDependencies: { [PACKAGE]: "file:vendor/a.tgz" } })), "file:vendor/a.tgz");
});
