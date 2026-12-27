import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { reviewableHead, withPatchIds } from "../../work-gate/causes/pr-reviews.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { PatchRead, UnreadPatchRead } from "./work-gate-no-review-for-conflicted-pr.types.ts";

afterEach(() => forgetActivation());

const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-04T13:00:00Z" }];
const CLEAN = { mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" };
const OLD_HEAD = "97222d54aaaaaaaa";
const prOf = (over: Record<string, unknown> = {}) => ({
  number: 148, headRefOid: OLD_HEAD, isDraft: false, statusCheckRollup: GREEN, updatedAt: "2026-10-04T13:59:00Z",
  headRefName: "agent/some-slug-3419", labels: [{ name: "session:worker-3419" }], closingIssuesReferences: [], comments: [], reviews: [],
  author: { login: "worker-3419" }, ...CLEAN, ...over,
});
const REQUIRED = ["gate"];
const check = (name: string, over: Record<string, unknown>) => ({ name, status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-04T13:00:00Z", ...over });
const GATE_OK = check("gate", {});
const TYPECHECK_RED = check("typecheck", { conclusion: "FAILURE" });
const keyedPr = (rollup: unknown[]) => prOf({ repoKey: "agent-org", repo: "a11ign/agent-org", statusCheckRollup: rollup });
test("(11) withPatchIds reads the patch for the pull request the question is open for, on the same list draftOrder reads", () => {
  const host = createFakeCodeHost();
  host.rowsWorld.gate.diffs.set(`main...${OLD_HEAD}`, "diff --git a/x b/x\n@@ -1 +1 @@\n-a\n+b\n");
  substituteCodeHost(host);
  const compares = () => host.rowsWorld.calls.filter((call) => call.startsWith("compareDiffOf "));
  const pr = keyedPr([GATE_OK, TYPECHECK_RED]);
  const [read] = withPatchIds([pr], undefined, REQUIRED) as PatchRead[];
  assert.deepEqual(Object.keys(read.patchIds ?? {}), [OLD_HEAD], "enriched at its head");
  assert.deepEqual(compares(), [`compareDiffOf main...${OLD_HEAD}`]);
  const [unread] = withPatchIds([pr], undefined, null) as UnreadPatchRead[];
  assert.equal(unread.patchIds, undefined, "an unread list: red on any check, as before");
  assert.equal(compares().length, 1, "and no call is paid for it");
  assert.equal(reviewableHead(pr, REQUIRED), OLD_HEAD);
  assert.equal(reviewableHead(pr, null), null);
});
