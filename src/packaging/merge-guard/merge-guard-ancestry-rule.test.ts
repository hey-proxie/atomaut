/**
 * RULE: DOES THIS HEAD CONTAIN main's TIP? -- #182/#165, #455's split into
 * `packages/agent-org/src/merge-guard/ancestry-rule.ts`. The clock cannot answer this: a run can finish AFTER main's tip
 * was committed while the branch still does not CONTAIN that commit, which is what ordinary concurrent
 * merging produces. `null` must never fall through to "contains it" -- that IS the false pass #182 fixed.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { ancestryReason } from "../../merge-guard/ancestry-rule.ts";

test("behindBy: 0 raises no reason -- the common, up-to-date case", () => {
  assert.deepEqual(ancestryReason(0), []);
});

test("THE #165 INCIDENT: a positive behindBy is named, and explains why a fresh run does not settle it", () => {
  const reasons = ancestryReason(2);
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /DOES NOT CONTAIN main's TIP — it is 2 commit\(s\) behind/);
  assert.match(reasons[0], /may be minutes fresh/,
    "the message must say why a recent run does not settle it, or the reader re-runs CI and tries again");
});

test("MUTATION target: a FAILED lookup (null) is never read as 'contains main's tip'", () => {
  assert.deepEqual(ancestryReason(null), [],
    "the pure rule is silent on null by design; the caller must treat null as CANNOT_ASK, never as 0");
});
