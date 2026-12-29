import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { workDirectory } from "./eval-world.test.support.ts";
import { installSkill, REVIEWER_EFFORT, REVIEWER_MODEL, SKILL_SOURCE } from "./reviewer.ts";

test("the eval measures the reviewer's own model and effort", () => {
  assert.equal(REVIEWER_MODEL, "gpt-5.6-luna");
  assert.equal(REVIEWER_EFFORT, "medium");
});

test("installSkill puts the shipped skill where Codex reads a project's skills, byte for byte", () => {
  const tree = workDirectory();
  const target = installSkill(tree);
  assert.equal(target, join(tree, ".agents", "skills", "row-review"));
  for (const name of ["SKILL.md", "LICENSE"]) assert.equal(readFileSync(join(target, name), "utf8"), readFileSync(join(SKILL_SOURCE, name), "utf8"));
  assert.throws(() => installSkill(workDirectory(), join(tmpdir(), "no-such-skill-dir")), /ENOENT/, "an eval never runs without the skill it claims to prove");
});
