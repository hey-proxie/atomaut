/**
 * The instants in these tests are UTC and the asserted times are London wall-clock times: September is BST (UTC+1) and December is GMT.
 * The late-edition path passes "HH:MM" as the now argument and reads only `.stated`, so that spelling must keep working.
 * Nothing here reads GitHub or spawns `gh`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { statedWritingTime } from "./stated-writing-time.ts";

test("#1345 ACCEPTANCE: written at 23:50 on 13 September and read at 00:30 London on the 14th is 40 minutes old", () => {
  assert.deepEqual(statedWritingTime("Written at 23:50 on 13 September.", new Date("2026-09-13T23:30:00Z")),
    { stated: "23:50", driftMinutes: 40 });
});

test("#1345 POSITIVE CONTROL: a same-day summary keeps its same-day age -- 07:20 read at 08:13 London is 53", () => {
  assert.deepEqual(statedWritingTime("Written at 07:20 on 13 September.", new Date("2026-09-13T07:13:00Z")),
    { stated: "07:20", driftMinutes: 53 });
});

test("#1345: a time stated LATER today is its distance ahead, never wrapped into yesterday", () => {
  assert.equal(statedWritingTime("Written at 09:30 on 14 September.", new Date("2026-09-13T23:30:00Z"))?.driftMinutes, 540);
});

test("#1345: the row's own after-midnight case, and a year boundary in GMT", () => {
  assert.equal(statedWritingTime("Written at 00:10 on 14 September.", new Date("2026-09-13T23:30:00Z"))?.driftMinutes, 20);
  assert.equal(statedWritingTime("Written at 23:50 on 31 December.", new Date("2027-01-01T00:30:00Z"))?.driftMinutes, 40);
});

test("#1345: with no day stated, or an \"HH:MM\" now, the age is within one day, as before -- stated, not fixed", () => {
  assert.equal(statedWritingTime("Written at 23:50.", new Date("2026-09-13T23:30:00Z"))?.driftMinutes, 1400);
  assert.deepEqual(statedWritingTime("Written at 23:50 on 13 September.", "00:30"), { stated: "23:50", driftMinutes: 1400 });
  assert.equal(statedWritingTime("We are on the date.", new Date("2026-09-13T07:13:00Z")), null);
});
