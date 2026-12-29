/** `supersedingGateVerdict`, on the recorded shapes of #1605 and #1617. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { newestConclusion } from "../../ci/newest-check-run.ts";
import { PR_1605_GATES, PR_1617_GATES, UNORDERED_PAIRS, withoutRunIds } from "./gate-runs.test.support.ts";
import { supersedingGateVerdict } from "./superseded-gate.ts";

test("#1623 ACCEPTANCE: #1617's recorded shape is blocked by a superseding cancelled gate -- both runs and the re-run "
  + "named, in either order", () => {
  for (const runs of [PR_1617_GATES, PR_1617_GATES.toReversed()]) {
    assertSupersededVerdict(runs);
  }
});

function assertSupersededVerdict(runs: object[]) {
  const verdict = supersedingGateVerdict({ armed: true, runs });
  assert.equal(verdict.code, "SUPERSEDED");
  assert.equal(verdict.reason, "blocked by a superseding cancelled gate: workflow run 34858134371's gate cancelled "
    + "after run 34858130620's gate succeeded at this head -- re-run workflow run 34858134371 to clear it");
}

test("#1623 CONTROL: #1605's shape -- the cancelled gate in the OLDER run, the success in a later one -- is not reported", () => {
  assert.equal(supersedingGateVerdict({ armed: true, runs: PR_1605_GATES }).code, "GREEN");
  assert.equal(supersedingGateVerdict({ armed: true, runs: PR_1605_GATES.toReversed() }).code, "GREEN");
});

test("#1623 CONTROL: a lone cancelled gate, with no success on the head, is an ordinary red and not this shape", () => {
  const verdict = supersedingGateVerdict({ armed: true, runs: [PR_1617_GATES[0]] });
  assert.equal(verdict.code, "RED");
  assert.match(verdict.reason, /ordinary red, not a superseded one/);
});

test("#1623: a newest gate still RUNNING after an older success is not reported -- it may yet succeed", () => {
  const running = { ...PR_1617_GATES[0], status: "IN_PROGRESS", conclusion: "", completedAt: "0001-01-01T00:00:00Z" };
  assert.equal(supersedingGateVerdict({ armed: true, runs: [running, PR_1617_GATES[1]] }).code, "RUNNING");
});

test("#1623: an unarmed PR, and a head with no gate run, are never this check's concern", () => {
  assert.equal(supersedingGateVerdict({ armed: false, runs: PR_1617_GATES }).code, "NOT_ARMED");
  assert.equal(supersedingGateVerdict({ armed: true, runs: [] }).code, "NO_GATE");
});

test("#1623: without run ids -- completion time alone -- #1617 reads SUCCESS and is not reported, which is how it "
  + "stayed invisible", () => {
  const byTime = withoutRunIds(PR_1617_GATES);
  assert.equal(newestConclusion(byTime, "gate"), "success");
  assert.equal(supersedingGateVerdict({ armed: true, runs: byTime }).code, "GREEN");
});

test("#1623, #1631's review: WITHOUT two distinct run ids a later-cancelled pair is UNORDERED -- never superseded, and "
  + "never a re-run naming no run", () => {
  for (const [label, runs] of Object.entries(UNORDERED_PAIRS)) {
    assertUnorderedPair(label, runs);
  }
});

function assertUnorderedPair(label: string, runs: object[]) {
  const verdict = supersedingGateVerdict({ armed: true, runs });
  assert.equal(verdict.code, "UNORDERED", label);
  assert.doesNotMatch(verdict.reason, /re-run|no run id|workflow run \d/, label);
  assert.match(verdict.reason, /do not carry distinct workflow run ids/, label);
}
