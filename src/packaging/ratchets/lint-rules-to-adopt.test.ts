/**
 * `lint-rules-to-adopt.json` names the lint rules that are off because the tree still breaks them. It may only lose rules, so that a rule once
 * adopted stays on, and each name in it must be a rule the lint package turns on, so that a misspelt name is not taken for one that is off.
 * That it only loses rules is judged against the real base, which starts git, in `lint-rules-to-adopt.e2e.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import cleanCode from "@hey-proxie/clean-code-lint";
import config from "../../../eslint.config.ts";

const LIST = "lint-rules-to-adopt.json";
const toAdopt: string[] = JSON.parse(readFileSync(new URL(`../../../${LIST}`, import.meta.url), "utf8"));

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
