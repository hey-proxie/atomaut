/**
 * Keep this file apart from `work-gate.test.ts`, which reaches `gh`: the token-less acceptance job refuses that file and would verify nothing here. Every read here is answered by the fake code host's rows.
 * `draftOrder` asks the review question of every green pull request, draft or not, so the label must bind both.
 * A REFUSAL is real whatever the pull request is waiting on, so the label does not hide it.
 * A red build is the author's work whether or not evidence is pending.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";

afterEach(() => forgetActivation());

const RULES = join(HOME_CHECKOUT, ".claude/rules/org-routing-and-timers.md");

test("#2416 done-when 2: the rules sentence says the author's prompt does not apply to a labelled PR", () => {
  const rules = readFileSync(RULES, "utf8").replaceAll(/\s+/g, " ");
  const at = rules.indexOf("PR n's reviewer is `reviewer-<n>`");
  assert.ok(at !== -1, "the sentence about the per-PR reviewer is still there");
  const bullet = rules.slice(at, rules.indexOf("- **ONE CALL IS ENOUGH"));
  assert.match(bullet, /The author re-prompts a live one after a push/, "the sentence the label amends still exists");
  assert.match(bullet, /Neither does for `awaiting-evidence` PRs/);
});
