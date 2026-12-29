import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { DECLARED_GAP, SET } from "./eval-world.test.support.ts";
import { RECORDED_DIR } from "./review-inputs.ts";
import { idOf, SETS } from "./sets.ts";

test("the set is the row's eleven: five that must be refused, six that must be approved, none twice", () => {
  assert.equal(SET.length, 11);
  assert.deepEqual(SET.filter((pr) => pr.label === "not convinced").map(idOf).toSorted(compareCodeUnits), ["agent-org#1057", "agent-org#1060", "agent-org#1138", "agent-org#1211", "agent-org#1243"]);
  assert.deepEqual(SET.filter((pr) => pr.label === "convinced").map(idOf).toSorted(compareCodeUnits), ["a11ign#5289", "agent-org#1063", "agent-org#1068", "agent-org#1078", "agent-org#1100", "agent-org#1149"]);
  assert.equal(new Set(SET.map((pr) => `${pr.repo}#${pr.number}`)).size, 11);
  assert.equal(SET.find((pr) => pr.number === 5289)?.repo, "a11ign/a11ign", "the one pull request of the other repository is read from that repository");
});


test("HEY-302: the declared-gap set is #2603 alone, to be refused, and its fixture names the same pull request and label", () => {
  assert.deepEqual(DECLARED_GAP.map((pr) => [idOf(pr), pr.label]), [["atomaut#2603", "not convinced"]]);
  const fixture = JSON.parse(readFileSync(join(RECORDED_DIR, "declared-gap-2603", "fixture.json"), "utf8"));
  assert.deepEqual([fixture.repo, fixture.number, fixture.label], [DECLARED_GAP[0].repo, DECLARED_GAP[0].number, DECLARED_GAP[0].label]);
});

test("HEY-452: the 2026-12-26 set replays #2928 and #2931, each without its Decision to be refused and with it to be approved", () => {
  assert.deepEqual(SETS["declared-gap-2026-12-26"].map((pr) => [idOf(pr), pr.label]),
    [["atomaut#2928", "not convinced"], ["atomaut#2928+decision", "convinced"], ["atomaut#2931", "not convinced"], ["atomaut#2931+decision", "convinced"]]);
});
