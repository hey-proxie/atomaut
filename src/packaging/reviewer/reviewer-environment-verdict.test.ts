/**
 * A reviewer's hand-off must be one its App can perform, and an Acceptance that fails as written is `not convinced`.
 * Nothing here reaches the network, since `gh` is a shell stub first on `PATH`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SKILL = fileURLToPath(new URL("../../skills/row-review/SKILL.md", import.meta.url));

test("#1398 the skill says a failing Acceptance is not convinced, and (environment) is only for a failure that disappears outside", () => {
  const skill = readFileSync(SKILL, "utf8");
  assert.ok(skill.includes("fails as written is `not convinced`"), "the sentence the verdict rests on");
  assert.match(skill, /\(environment\)` is only for a failure that disappears outside/, "where (environment) is allowed");
});
