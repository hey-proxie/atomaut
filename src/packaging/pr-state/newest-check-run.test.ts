// @ts-check
/**
 * `newestConclusion`, `newestPerName`, `newestRun` and `normaliseConclusion` stay in the module because `queue-stalled.ts` still reads them.
 * GitHub reports an in-flight run with the zero date and an empty conclusion, not nulls.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { newestConclusion, newestPerName, newestRun, normaliseConclusion, SUCCESS } from "../../ci/newest-check-run.ts";
import type { CheckRunTiming } from "./newest-check-run.types.ts";

/**
 * GitHub keeps a superseded check run attached to its head for ever, so the newest run decides and a failure in a cancelled run must not outrank the success that replaced it.
 */
const CANCELLED_THEN_SUCCESS = [
  { name: "ts", conclusion: "CANCELLED", completedAt: "2026-09-08T07:32:30Z", startedAt: "2026-09-08T07:32:00Z" },
  { name: "gate", conclusion: "FAILURE", completedAt: "2026-09-08T07:32:37Z", startedAt: "2026-09-08T07:32:35Z" },
  { name: "gate", conclusion: "SUCCESS", completedAt: "2026-09-08T07:35:37Z", startedAt: "2026-09-08T07:35:34Z" },
];

test("newestConclusion: a superseded FAILURE never outranks the newer SUCCESS (#498)", () => {
  assert.equal(newestConclusion(CANCELLED_THEN_SUCCESS, "gate"), SUCCESS);
});

test("newestConclusion: ARRAY ORDER IS NOT TRUSTED -- newest-first input gives the same answer", () => {
  assert.equal(newestConclusion([...CANCELLED_THEN_SUCCESS].toReversed(), "gate"), SUCCESS);
});

test("newestConclusion: a genuinely failing head is STILL read as failing", () => {
  const runs = [
    { name: "gate", conclusion: "SUCCESS", completedAt: "2026-09-08T07:00:00Z", startedAt: "2026-09-08T06:59:00Z" },
    { name: "gate", conclusion: "FAILURE", completedAt: "2026-09-08T08:00:00Z", startedAt: "2026-09-08T07:59:00Z" },
  ];
  assert.equal(newestConclusion(runs, "gate"), "failure");
});

test("newestConclusion: a still-running newest run reports null, 'not yet answered', not 'failing' (#488)", () => {
  const runs = [
    { name: "gate", conclusion: "FAILURE", completedAt: "2026-09-08T07:32:37Z", startedAt: "2026-09-08T07:32:35Z" },
    { name: "gate", conclusion: "", completedAt: "0001-01-01T00:00:00Z", startedAt: "2026-09-08T07:40:00Z" },
  ];
  assert.equal(newestConclusion(runs, "gate"), null);
});

test("newestConclusion: no run of that name, an empty rollup and a null rollup are all null, never a throw", () => {
  assert.equal(newestConclusion(CANCELLED_THEN_SUCCESS, "mergeSafety"), null);
  assert.equal(newestConclusion([], "gate"), null);
  assert.equal(newestConclusion(null, "gate"), null);
});

test("newestConclusion: an UNTIMED entry never outranks a timed one -- absence is not newness", () => {
  const runs = [
    { name: "gate", conclusion: "SUCCESS", completedAt: "2026-09-08T07:35:37Z", startedAt: "2026-09-08T07:35:34Z" },
    { name: "gate", conclusion: "FAILURE", completedAt: JSON.parse("null"), startedAt: JSON.parse("null") },
  ];
  assert.equal(newestConclusion(runs, "gate"), SUCCESS);
});

test("newestConclusion: startedAt is the fallback key when completedAt is absent on both", () => {
  const runs = [
    { name: "gate", conclusion: "FAILURE", completedAt: JSON.parse("null"), startedAt: "2026-09-08T07:00:00Z" },
    { name: "gate", conclusion: "SUCCESS", completedAt: JSON.parse("null"), startedAt: "2026-09-08T08:00:00Z" },
  ];
  assert.equal(newestConclusion(runs, "gate"), SUCCESS);
});

const gate = (conclusion: string, startedAt: string, { completedAt, run }: CheckRunTiming) => ({
  name: "gate", conclusion, startedAt, completedAt,
  ...(run && { detailsUrl: `https://github.com/a11ign/a11ign/actions/runs/${run}/job/1` }),
});
/**
 * When both entries name a workflow run, the newer run decides, not the later completion: a cancelled gate in the newer run completed first and still held its PR.
 */
const CANCELLED_NEWEST = [
  gate("CANCELLED", "2026-09-14T14:49:33Z", { completedAt: "2026-09-14T14:49:32Z", run: 34_858_134_371 }),
  gate("SUCCESS", "2026-09-14T14:51:37Z", { completedAt: "2026-09-14T14:51:42Z", run: 34_858_130_620 }),
];
const SUCCESS_NEWEST = [
  gate("CANCELLED", "2026-09-14T14:22:34Z", { completedAt: "2026-09-14T14:22:33Z", run: 34_855_015_256 }),
  gate("SUCCESS", "2026-09-14T14:26:18Z", { completedAt: "2026-09-14T14:26:21Z", run: 34_855_153_052 }),
];

test("newestConclusion: #1617's cancelled gate is newest -- its workflow run is newer -- in either order", () => {
  assert.equal(newestConclusion(CANCELLED_NEWEST, "gate"), "cancelled");
  assert.equal(newestConclusion([...CANCELLED_NEWEST].toReversed(), "gate"), "cancelled");
});

test("newestConclusion: #1605's success, in the later workflow run, stays newest", () => {
  assert.equal(newestConclusion(SUCCESS_NEWEST, "gate"), SUCCESS);
  assert.equal(newestConclusion([...SUCCESS_NEWEST].toReversed(), "gate"), SUCCESS);
});

test("newestConclusion: entries with no run id are ordered by time alone, so #1617 reads as it did before #1623", () => {
  const withoutIds = CANCELLED_NEWEST.map(({ detailsUrl, ...rest }) => { void detailsUrl; return rest; });
  assert.equal(newestConclusion(withoutIds, "gate"), SUCCESS);
});

test("newestRun: a MIXED pair (one run id, one not) and a pair in the SAME run fall back to time", () => {
  const [withId, withSecondId] = CANCELLED_NEWEST;
  const { detailsUrl, ...noId } = withSecondId;
  void detailsUrl;
  assert.equal(newestRun([withId, noId], "gate")?.conclusion, "SUCCESS", "mixed: the later completion wins");
  assert.equal(newestRun([noId, withId], "gate")?.conclusion, "SUCCESS");
  const sameRun = { ...withSecondId, detailsUrl: withId.detailsUrl };
  assert.equal(newestRun([withId, sameRun], "gate")?.completedAt, "2026-09-14T14:51:42Z", "same run: the later completion wins");
});

test("normaliseConclusion: every spelling of absence is null and every verdict is lower case (#1100)", () => {
  assert.equal(normaliseConclusion("SUCCESS"), "success");
  assert.equal(normaliseConclusion("success"), "success");
  for (const absent of ["", undefined, JSON.parse("null")]) assert.equal(normaliseConclusion(absent), null);
});

test("newestPerName takes the NEWEST run of a name, never the first (#498/#500/#517/#582)", () => {
  const rollup = [
    { name: "gate", conclusion: "FAILURE", completedAt: "2026-09-09T07:00:00Z" },
    { name: "gate", conclusion: "SUCCESS", completedAt: "2026-09-09T07:30:00Z" },
  ];
  assert.equal(newestPerName(rollup)[0].conclusion, "SUCCESS");
  assert.equal(newestPerName(rollup.toReversed())[0].conclusion, "SUCCESS",
    "and the answer must not depend on the order GitHub happened to return them in");
});

test("an in-flight check reports the ZERO DATE and must not outrank a real completion", () => {
  const rollup = [
    { name: "gate", conclusion: "SUCCESS", completedAt: "2026-09-09T07:30:00Z" },
    { name: "gate", conclusion: "", completedAt: "0001-01-01T00:00:00Z", startedAt: "0001-01-01T00:00:00Z" },
  ];
  assert.equal(newestPerName(rollup)[0].conclusion, "SUCCESS");
});

test("an entry's times and address given as null order as ones left out", () => {
  const dated = { name: "gate", conclusion: "SUCCESS", completedAt: "2026-10-01T00:00:00Z" };
  const bare = { name: "gate", conclusion: "FAILURE" };
  const nulled = { ...bare, completedAt: JSON.parse("null"), startedAt: JSON.parse("null"), detailsUrl: JSON.parse("null") };
  for (const undated of [bare, nulled]) {
    assert.deepEqual([newestConclusion([dated, undated], "gate"), newestConclusion([undated, dated], "gate")], [newestConclusion([dated, bare], "gate"), newestConclusion([bare, dated], "gate")]);
  }
});
