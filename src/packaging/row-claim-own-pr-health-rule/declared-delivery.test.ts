/**
 * `Delivers:` declarations: which rows a pull request declares, how a declared delivery clears a row in build, and what the refusal says while none does.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { inBuildReason } from "../../row-claim/held-row/own-pr-health-rule.ts";
import { lookupHeldRows } from "../../row-claim/held-row/own-pr-health-rule/held-row-facts.ts";
import { crossRef,delivered, fleet } from "./declared-delivery.test.support.ts";
import { dependenciesOf,fakeWorld, heldRow, inBuild } from "./own-pr-health-fixture.ts";

afterEach(() => forgetActivation());

test("#2026: a declared delivery clears the row its `Closes: none` PR could not", () => {
  assert.equal(inBuildReason([{ ...inBuild, number: 2000, deliveringPr: delivered }]), null,
    "the commit IS proposed; `Closes:` simply cannot say so without auto-closing a row that owes a host step");
});

test("#2026: a declared delivery that proposes NO Region path leaves the row in build", () => {
  const reason = inBuildReason([{ ...inBuild, number: 2000,
    deliveringPr: { ...delivered, proposesRegionPath: false } }]);
  assert.ok(reason, "a declaration is a claim; changing one of the row's declared files is the proposal");
  assert.match(reason as string, /#2000 is IN BUILD/);
});

test("#2026: a declared delivery that was CLOSED unmerged leaves the row in build", () => {
  assert.ok(inBuildReason([{ ...inBuild, deliveringPr: { ...delivered, state: "CLOSED" } }]));
});

test("#2026: a MERGED declared delivery clears it too — the row stays open for its host step", () => {
  assert.equal(inBuildReason([{ ...inBuild, deliveringPr: { ...delivered, state: "MERGED" } }]), null);
});

const REGION = "```\npackages/agent-org/host/units.mjs\n```";

test("#2026: a row already cleared by `Closes:` costs NO delivery lookup", () => {
  const { seen, rows } = fleet({ closingPr: "OPEN", region: REGION });
  assert.ok(rows, "the held rows were read");
  assert.equal(inBuildReason(rows), null);
  assert.ok(seen().includes("closingPullsOf"), "the control: the closing pull request WAS asked for");
  assert.ok(!seen().includes("crossReferencingPullsOf"), `the delivery lookup must not run — reads were ${seen().join(",")}`);
});

test("#2026: a row in build IS asked, and the Region overlap is the tree's own `regionCovers`", () => {
  const { seen, rows } = fleet({ region: REGION, timelineNodes: [
    crossRef({ number: 2011, state: "OPEN", body: "Closes: none -- the host install finishes it\n"
      + "Delivers: #2000\n" })], filePaths: { 2011: ["packages/agent-org/host/units.mjs"] } });
  assert.ok(seen().includes("crossReferencingPullsOf"));
  assert.deepEqual(rows?.[0].deliveringPr, { state: "OPEN", proposesRegionPath: true });
  assert.equal(inBuildReason(rows ?? []), null, "#2026's own open-check, end to end");
});

test("#2026: a declaring PR that touches none of the Region's files still leaves the row in build", () => {
  const { rows } = fleet({ region: REGION, timelineNodes: [
    crossRef({ number: 2011, state: "OPEN", body: "Delivers: #2000" })],
  filePaths: { 2011: ["docs/unrelated.md"] } });
  assert.deepEqual(rows?.[0].deliveringPr, { state: "OPEN", proposesRegionPath: false });
  assert.ok(inBuildReason(rows ?? []), "the row's own bar: a PR that never proposed its commits clears nothing");
});

test("#2026: the refusal names the `Delivers:` line, by row number, and what makes it count", () => {
  const reason = String(inBuildReason([{ ...inBuild, number: 2000 }]));
  assert.match(reason, /add a line reading `Delivers: #2000`/,
    "by NUMBER, so the line is copy-pasteable rather than a template the reader fills in wrong");
  assert.match(reason, /open or merged AND changes at least one path/,
    "and the second condition, or the remedy is followable and still fails");
  assert.match(reason, /`## Region`/, "naming WHERE those paths are declared");
});

test("#2026: the remedy is printed only in the refusal, and mutating it out goes red", () => {
  const withoutTheRemedy = String(inBuildReason([{ ...inBuild, number: 2000 }]))
    .replace(/\n {2}If a pull request ALREADY PROPOSES[\s\S]*$/, "");
  assert.doesNotMatch(withoutTheRemedy, /Delivers:/,
    "the mutation genuinely removes what those assertions look at");
  assert.match(withoutTheRemedy, /#2000 is IN BUILD/,
    "and it is still recognisably the same refusal, so the mutation changes the MEANING, not the subject");
  assert.equal(inBuildReason([{ ...inBuild, deliveringPr: delivered }]), null,
    "while a row that is NOT refused is handed no remedy at all");
});

test("#2026: a FAILED delivery lookup leaves the row IN BUILD — the clause fails to not clearing", () => {
  const world = fakeWorld();
  heldRow({ world, session: "worker-capture", number: 2000, over: { body: `## Region\n\n${REGION}\n` } });
  world.failures.set("crossReferencingPullsOf", new Error("gh: GraphQL 502"));
  const rows = lookupHeldRows("worker-capture", 2026, dependenciesOf(world));
  assert.notEqual(rows, null, "the HELD reading answered, so the claim is not inconclusive overall");
  assert.equal(rows?.[0].deliveringPr, undefined);
  assert.ok(inBuildReason(rows ?? []), "a new clause must not change the rule's behaviour under failure");
});
