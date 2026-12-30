import assert from "node:assert/strict";
import { test } from "node:test";

import type { CheckRecord, ChecksFile } from "../checks.ts";
import { MAX_READS_AGAIN, READ_AGAIN_MAX_MS, READ_AGAIN_MIN_MS, readAgain } from "./read-again.ts";

const NOW = 1_000_000_000_000;
const DAY = 24 * 60 * 60_000;
const check = (over: Partial<CheckRecord> = {}): CheckRecord => ({ id: "HEY-33#1", key: "HEY-33", url: null, line: "x", owner: null, runner: "agent", listedAt: 1000, state: "open", ...over });
const fileOf = (one: CheckRecord): ChecksFile => ({ checks: { [one.id]: one } });
const verdict = (id: string, readAgainAt: number) => ({ id, readAgainAt, evidence: "the log covers 3 of 7 days" });

test("HEY-220: a read-again leaves the check open, due at the time named, counts the read, resets the verifier and clears waitingFor", () => {
  const open = check({ verifier: { run: "c1", tries: 2 }, waitingFor: "run" });
  const next = readAgain(fileOf(open), verdict(open.id, NOW + 2 * DAY), NOW).checks[open.id];
  assert.deepEqual([next.state, next.dueAt, next.readAgain, next.verifier, next.waitingFor], ["open", NOW + 2 * DAY, { times: 1, why: "the log covers 3 of 7 days" }, { run: null, tries: 0 }, undefined]);
});

test("HEY-220: a time earlier than an hour on, or later than 7 days on, is held to that range", () => {
  const one = check();
  assert.equal(readAgain(fileOf(one), verdict(one.id, NOW - DAY), NOW).checks[one.id].dueAt, NOW + READ_AGAIN_MIN_MS);
  assert.equal(readAgain(fileOf(one), verdict(one.id, NOW + 30 * DAY), NOW).checks[one.id].dueAt, NOW + READ_AGAIN_MAX_MS);
});

test("HEY-220: after the reads again are spent, the next one closes the check failed by the board, with the evidence prefixed and cut to 300", () => {
  const spent = check({ readAgain: { times: MAX_READS_AGAIN, why: "earlier" } });
  const closed = readAgain(fileOf(spent), { id: spent.id, readAgainAt: NOW + DAY, evidence: "y".repeat(300) }, NOW).checks[spent.id];
  assert.deepEqual([closed.state, closed.closedBy, closed.closedAt], ["failed", "board", NOW]);
  assert.equal(closed.result?.length, 300);
  assert.ok(closed.result?.startsWith("still not enough to decide after 3 reads again: yyy"));
  const last = check({ readAgain: { times: MAX_READS_AGAIN - 1, why: "earlier" } });
  assert.equal(readAgain(fileOf(last), verdict(last.id, NOW + DAY), NOW).checks[last.id].readAgain?.times, MAX_READS_AGAIN, "the third read again is still a wait");
});

test("HEY-220: a check that is missing or not open is left as it was", () => {
  const closed = check({ state: "passed", result: "ok", closedBy: "agent", closedAt: 5 });
  const file = fileOf(closed);
  assert.equal(readAgain(file, verdict(closed.id, NOW + DAY), NOW), file);
  assert.equal(readAgain(file, verdict("HEY-9#1", NOW + DAY), NOW), file);
});

const WAIT = { pullRequest: "https://github.com/a11ign/control/pull/9", until: "merged" } as const;

test("HEY-469: a read-again replaces the wait before it, and drops one it does not repeat", () => {
  const open = check({ waitsFor: { ...WAIT, until: "released" } });
  assert.deepEqual(readAgain(fileOf(open), { ...verdict(open.id, NOW + DAY), waitsFor: WAIT }, NOW).checks[open.id].waitsFor, WAIT);
  assert.equal(readAgain(fileOf(open), verdict(open.id, NOW + DAY), NOW).checks[open.id].waitsFor, undefined);
});

test("HEY-469: the events that made a check due are carried forward, and none is waited for again", () => {
  const woke = ["https://github.com/a11ign/control/pull/9 merged"];
  const open = check({ readAgain: { times: 1, why: "earlier", woke } });
  const again = readAgain(fileOf(open), { ...verdict(open.id, NOW + DAY), waitsFor: WAIT }, NOW).checks[open.id];
  assert.deepEqual([again.waitsFor, again.readAgain?.woke], [undefined, woke]);
  const other = { ...WAIT, until: "released" } as const;
  assert.deepEqual(readAgain(fileOf(open), { ...verdict(open.id, NOW + DAY), waitsFor: other }, NOW).checks[open.id].waitsFor, other);
});

test("HEY-469: a read-again that names no event, on a check an event already woke, records no wait", () => {
  const open = check({ readAgain: { times: 1, why: "earlier", woke: ["x merged"] } });
  const again = readAgain(fileOf(open), verdict(open.id, NOW + DAY), NOW).checks[open.id];
  assert.equal("waitsFor" in again, false);
});
