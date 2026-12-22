/**
 * Split out of `src/row-claim.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "./plugins/active.ts";
import { claimRecordComment, claimRow } from "./row-claim.ts";

import {
  CLAIM_DEPS, ROW, SESSION, TRACKER, WAITING_BODY, withReferenced,
} from "./row-claim.test.support.ts";

afterEach(() => forgetActivation());

test("#1281: a row the gate released on its unmet wait (no claim labels left) is refused its re-claim by the same holder", () => {
  const gh = withReferenced("open", { second: ["ready", "was-ready"], bodies: { second: WAITING_BODY } });
  gh.second().say(claimRecordComment({ session: SESSION, branch: "agent/x-agent-org-575", worktree: "../wt-agent-org-575", released: true }));
  const result = claimRow(ROW, SESSION, { tracker: TRACKER, ...CLAIM_DEPS });
  assert.equal(result.claimed, false);
  assert.deepEqual(gh.writes, []);
});
