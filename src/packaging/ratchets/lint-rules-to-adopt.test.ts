/**
 * `lint-rules-to-adopt.json` names the lint rules that are off because the tree still breaks them. It may only lose rules, so that a rule once
 * adopted stays on, and each name in it must be a rule the lint package turns on, so that a misspelt name is not taken for one that is off.
 * That it only loses rules is judged against the real base, which starts git, in `lint-rules-to-adopt.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import cleanCode from "@hey-proxie/clean-code-lint";

import config from "../../../eslint.config.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { RuleSettings } from "./lint-rules-to-adopt.test.types.ts";

const LIST = "lint-rules-to-adopt.json";
const toAdopt: string[] = JSON.parse(readFileSync(new URL(`../../../${LIST}`, import.meta.url), "utf8"));

/** The rules the lint package turns on or off in any of its configs. */
const packageRules = new Set(Object.values(cleanCode.configs).flat().flatMap((entry) => Object.keys(entry.rules ?? {})));

test("each rule on the list is one the lint package turns on, named once", () => {
  assert.deepEqual(toAdopt.filter((rule) => !packageRules.has(rule)), []);
  assert.equal(new Set(toAdopt).size, toAdopt.length);
});

/**
 * Whether a rule's setting turns it off.
 * @param setting the rule's setting, as the config or the lint package writes it
 */
const isOff = (setting: unknown): boolean => setting === "off" || setting === 0;

/**
 * Whether an entry is for `files` it names one by one, as `docs/lint-burndown.md` allows for a file a rule is wrong for. A pattern is not a name.
 */
const isForNamedFiles = ({ files }: RuleSettings): boolean => files !== undefined && files.flat().every((file) => !/[*?{[]/.test(file));

/** The rules that some entry of `entries` turns off. */
const turnedOffBy = (entries: readonly RuleSettings[]): string[] => entries.flatMap((entry) => Object.entries(entry.rules ?? {})).filter(([, setting]) => isOff(setting)).map(([rule]) => rule);

test("an entry for named files is told from one with a pattern, and from one for every file", () => {
  assert.equal(isForNamedFiles({ files: ["src/a.ts"] }), true);
  assert.equal(isForNamedFiles({ files: ["src/a.ts", "src/*.ts"] }), false);
  assert.equal(isForNamedFiles({}), false);
});

test("the config turns off the rules on the list and no other", () => {
  const offInThePackage = new Set(turnedOffBy(Object.values(cleanCode.configs).flat()));
  const own = (rules: readonly string[]): string[] => [...new Set(rules)].filter((rule) => packageRules.has(rule) && !offInThePackage.has(rule)).toSorted(compareCodeUnits);
  const forPatterns = config.filter((entry) => !isForNamedFiles(entry));
  assert.deepEqual(own(turnedOffBy(forPatterns)), own(toAdopt));
});
