/**
 * `lint-rules-to-adopt.json` names the lint rules that are off because the tree still breaks them. It may only lose rules, so that a rule once
 * adopted stays on, and each name in it must be a rule the lint package turns on, so that a misspelt name is not taken for one that is off.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import cleanCode from "@hey-proxie/clean-code-lint";
import config from "../../../eslint.config.ts";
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

test("each rule on the list is one the lint package turns on, named once", () => {
  const turnedOn = new Set(Object.values(cleanCode.configs).flat().flatMap((entry) => Object.keys(entry.rules ?? {})));
  assert.deepEqual(toAdopt.filter((rule) => !turnedOn.has(rule)), []);
  assert.equal(new Set(toAdopt).size, toAdopt.length);
});

/**
 * Whether a rule's setting turns it off.
 * @param setting the rule's setting, as the config or the lint package writes it
 */
const isOff = (setting: unknown): boolean => setting === "off" || setting === 0;

test("the config turns off the rules on the list and no other", () => {
  const off = config.flatMap((entry) => Object.entries(entry.rules ?? {})).filter(([rule, setting]) => /^(unicorn|clean-code)\//.test(rule) && isOff(setting)).map(([rule]) => rule);
  const exemptInTests = new Set(Object.values(cleanCode.configs).flat().flatMap((entry) => Object.entries(entry.rules ?? {})).filter(([, setting]) => isOff(setting)).map(([rule]) => rule));
  assert.deepEqual([...new Set(off)].filter((rule) => !exemptInTests.has(rule)).toSorted((a, b) => (a < b ? -1 : Number(a > b))), toAdopt.filter((rule) => !exemptInTests.has(rule) && rule.includes("/")).toSorted((a, b) => (a < b ? -1 : Number(a > b))));
});
