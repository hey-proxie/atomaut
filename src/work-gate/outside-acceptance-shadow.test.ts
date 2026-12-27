/**
 * The gate's own seams are injected (`verdictOf`, `outsideSwitches`, `log`, `stateDir`), so no test reaches `gh`, a checkout or a runner.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { OUTSIDE_ACCEPTANCE_FLAG, isOutsideAcceptanceOn, orgSideAcceptanceEligibility, shadowAcceptanceVerdict } from "../specs/acceptance-commands.ts";
import type { OrgSideVerdict } from "../specs/acceptance-commands.types.ts";

const HEAD = "1111111111111111111111111111111111111111";
const BASE = "a11ign/a11ign";
const agentPr = (over: Record<string, unknown> = {}) => ({ number: 1, headRefName: "agent/some-row-1612", headRefOid: HEAD, isCrossRepository: false, body: "x",
  headRepository: { nameWithOwner: BASE }, author: { login: "a11ign-worker[bot]" }, ...over });
const ON = { [OUTSIDE_ACCEPTANCE_FLAG]: true };
/**
 * Switch sets that keep the acceptance shadow off. `outside.guards` on is the guards shadow's flag, not this one: it must not turn this on.
 */
const OFF: Record<string, unknown>[] =[{}, { [OUTSIDE_ACCEPTANCE_FLAG]: false }, { [OUTSIDE_ACCEPTANCE_FLAG]: "true" }, { [OUTSIDE_ACCEPTANCE_FLAG]: 1 }];
const verdict = (kind: OrgSideVerdict["kind"], head = HEAD): OrgSideVerdict => ({ kind, head, lines: [], why: `${kind} from the verdict seam` } as OrgSideVerdict);
function assertNoAcceptanceCallWhenOff(switches: Record<string, unknown>) {
  let calls = 0;
  assert.deepEqual(shadowAcceptanceVerdict(agentPr(), { switches, verdictOf: () => { calls++; return verdict("pass"); }, byDeclaredIdentity: () => true, baseRepo: BASE, checkout: () => "", }), { on: false });
  assert.equal(calls, 0, JSON.stringify(switches));
}

test("(1579 i) the flag is `outside.acceptance`, and only a literal true turns it on: absent, false and every other value are off", () => {
  assert.equal(OUTSIDE_ACCEPTANCE_FLAG, "outside.acceptance");
  assert.equal(isOutsideAcceptanceOn({ "outside.acceptance": true }), true, "POSITIVE CONTROL");
  for (const off of [...OFF, { "outside.guards": true }, null, undefined]) assert.equal(isOutsideAcceptanceOn(off as never), false, JSON.stringify(off));
});

test("(1579 vii) the shadow does not depend on the gate's own call: `shadowAcceptanceVerdict` with a `verdictOf` seam asks it only when the flag is on", () => {
  for (const switches of OFF) assertNoAcceptanceCallWhenOff(switches);
  let calls = 0;
  const shadow = shadowAcceptanceVerdict(agentPr(), { switches: ON, job: "pass", verdictOf: () => { calls++; return verdict("pass"); }, byDeclaredIdentity: () => true, baseRepo: BASE, checkout: () => "" });
  assert.equal(calls, 1, "POSITIVE CONTROL: on, asked once");
  assert.equal(shadow.on && shadow.agreement, "agree");
  assert.equal(orgSideAcceptanceEligibility(agentPr(), { byDeclaredIdentity: () => true, baseRepo: BASE }).eligible, true);
});
