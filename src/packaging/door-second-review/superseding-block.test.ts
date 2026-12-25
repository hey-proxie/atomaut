/**
 * agent-org#514: an approval may supersede the same account's standing CHANGES_REQUESTED at an equal patch, when it names the block.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { FIRST, openerAt } from "./second-review-fixture.ts";
import { verdictAmong } from "../../review/review-verdict.ts";

test("514 (7) the door and the gate agree: once the APPROVE names the block, the gate reads the pull request as convinced, not as the block", () => {
  const head = FIRST;
  const block = { id: "r1", submittedAt: "2026-10-09T14:41:48Z", state: "CHANGES_REQUESTED", body: `${openerAt(head).replace(": convinced", ": not convinced")}\n\nbody` };
  const correction = { id: "r2", submittedAt: "2026-10-09T15:10:00Z", state: "APPROVED",
    body: `${openerAt(head)}\n\nSupersedes my not-convinced review r1 (\`Review of #7 at \\\`${head.slice(0, 8)}\\\`\`).` };
  const before = verdictAmong({ headRefOid: head, author: { login: "worker-9" }, reviews: [block] }, [head]);
  const after = verdictAmong({ headRefOid: head, author: { login: "worker-9" }, reviews: [block, correction] }, [head]);
  assert.equal(before.verdict, "not-convinced", "the block alone stands");
  assert.equal(after.verdict, "convinced", "the correction is the newest verdict at the head");
  assert.equal(after.id, "r2");
});
