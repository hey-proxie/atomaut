/** HEY-602: a routed check with no try left is closed with no result, and a newly routed one gets a try */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { CheckRecord, ChecksFile } from "../checks.ts";
import type { CheckRunner } from "./capability.types.ts";
import { closeSpentRouted, routeWithTry } from "./spent-tries.ts";

const MAC: readonly CheckRunner[] = [{ name: "mac-runner", has: ["chairman-mac"] }];
const NEEDS = { capability: "chairman-mac", why: "the search could not answer" };
const ROUTED = { ...NEEDS, routedTo: "mac-runner" };

const check = (over: Partial<CheckRecord> = {}): CheckRecord => ({
  id: "A11-314#1", key: "A11-314", url: null, line: "the line", owner: null, runner: "agent", listedAt: 0, state: "open", verifier: { run: null, tries: 2 }, needs: ROUTED, ...over,
});
const fileOf = (one: CheckRecord): ChecksFile => ({ checks: { [one.id]: one } });
const only = (file: ChecksFile): CheckRecord => file.checks["A11-314#1"];

test("HEY-602: a routed check with both tries used and no run is closed failed with no result, naming the runner, the capability and what the last run said", () => {
  const file = fileOf(check());
  const closed = only(closeSpentRouted(file, 5));
  assert.deepEqual([closed.state, closed.noResult, closed.closedBy, closed.closedAt], ["failed", true, "board", 5]);
  assert.equal(closed.result, "no verifier run could answer this in 2 tries, though mac-runner has chairman-mac; the last said: the search could not answer");
});

const LEFT_ALONE: readonly (readonly [string, Partial<CheckRecord>])[] = [
  ["has a try left", { verifier: { run: null, tries: 1 } }],
  ["has a last run that is still live", { verifier: { run: "c2", tries: 2 } }],
  ["is routed nowhere", { needs: NEEDS }],
  ["is not an agent's", { runner: "person" }],
  ["is already closed", { state: "passed" }],
];
for (const [name, over] of LEFT_ALONE) {
  test(`HEY-602: a check that ${name} is not closed for spent tries`, () => {
    const file = fileOf(check(over));
    assert.equal(closeSpentRouted(file, 5), file);
  });
}

test("HEY-602: the evidence built from a 300-character why is accepted", () => {
  const file = fileOf(check({ needs: { ...ROUTED, why: "x".repeat(300) } }));
  const closed = only(closeSpentRouted(file, 5));
  assert.deepEqual([closed.state, closed.result?.length], ["failed", 300]);
});

test("HEY-602: a check with no try left that is newly routed gets exactly one", () => {
  const file = fileOf(check({ needs: NEEDS }));
  const routed = only(routeWithTry(file, MAC));
  assert.deepEqual([routed.needs?.routedTo, routed.verifier], ["mac-runner", { run: null, tries: 1 }]);
});

test("HEY-602: a newly routed check with a try left keeps its count", () => {
  const file = fileOf(check({ needs: NEEDS, verifier: { run: null, tries: 0 } }));
  const routed = only(routeWithTry(file, MAC));
  assert.deepEqual([routed.needs?.routedTo, routed.verifier?.tries], ["mac-runner", 0]);
});

test("HEY-602: a check already routed is unchanged", () => {
  const file = fileOf(check());
  assert.equal(routeWithTry(file, MAC), file);
});

test("HEY-602: a newly routed check whose last run is still live keeps that run and its count", () => {
  const file = fileOf(check({ needs: NEEDS, verifier: { run: "c2", tries: 2 } }));
  const routed = only(routeWithTry(file, MAC));
  assert.deepEqual([routed.needs?.routedTo, routed.verifier], ["mac-runner", { run: "c2", tries: 2 }]);
});

const OTHER = check({ id: "A11-315#1", state: "passed", needs: undefined });
const beside = (one: CheckRecord): ChecksFile => ({ checks: { [one.id]: one, [OTHER.id]: OTHER } });

test("HEY-602: closing one check keeps the others", () => {
  const file = beside(check());
  assert.equal(closeSpentRouted(file, 5).checks[OTHER.id], OTHER);
});

test("HEY-602: giving a newly routed check its try keeps the others", () => {
  const file = beside(check({ needs: NEEDS }));
  assert.equal(routeWithTry(file, MAC).checks[OTHER.id], OTHER);
});

test("HEY-602: a check with no try left that no runner can take is given none", () => {
  const file = fileOf(check({ needs: NEEDS }));
  assert.equal(routeWithTry(file, []), file);
});
