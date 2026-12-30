import assert from "node:assert/strict";
import { test } from "node:test";

import { AFTER_MERGE_CHECKS_HEADING, AFTER_MERGE_CHECKS_RULE } from "./format.ts";

test("A11-302: the planner's rule names the section, its fields, the four runners, the twelve observe specs, and refuses the session", () => {
  for (const words of [AFTER_MERGE_CHECKS_HEADING, "`- Runner: board`, `agent`, `ticket` or `person`", "- Escalation: <id>", "- Observe: <spec>", "- Pass: absent | present", "- Window: <30m | 6h | 7d>", "- Evidence:",
    "sweep-ticket [<repo>:<package>]", "review <pull request URL>", "queue-merge <owner/repo>", "wake [fleetJob|ciRun|pullRequest|ticket]",
    "run-log <event kind> [<text>]", "merge-queue <owner/repo> [<failed job>]", "ci-history <owner/repo> <workflow> [<branch>]", "doctor <host> <check>", "release-assets <owner/repo> <asset> [<count>]", "stack-merge <owner/repo>", "`ci-total`", "`loop-hour`",
    "(`run-log`, `merge-queue`, `ci-history`, `doctor`, `release-assets`, `stack-merge`, `ci-total`, `loop-hour`)"]) {
    assert.ok(AFTER_MERGE_CHECKS_RULE.includes(words), words);
  }
  assert.match(AFTER_MERGE_CHECKS_RULE, /The org verifies its own work: `session` is not a runner, and the board sends the plan back if it names it or names the chairman's session in any field/);
  assert.match(AFTER_MERGE_CHECKS_RULE, /A week-long check \("for a week, no X happens"\) is a `board` check with `Pass: absent` and `Window: 7d`: it passes when the window closes clean, and fails on the first breach, citing the event/);
  assert.match(AFTER_MERGE_CHECKS_RULE, /A check a person would merely run is an `agent` check/);
  assert.ok(!/is written as `session`/.test(AFTER_MERGE_CHECKS_RULE), "the old rule is gone");
});
