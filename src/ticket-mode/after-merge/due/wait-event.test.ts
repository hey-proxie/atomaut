import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../../lib/test-each.ts";
import type { CheckRecord, ChecksFile } from "../checks.ts";
import { awaitedReleases, dueByEvent, mergeAmong, waitKey, waitsForOf, waitWords } from "./wait-event.ts";
import type { EventFacts, WaitsFor } from "./wait-event.types.ts";

const NOW = 1_000_000;
const PULL = "https://github.com/a11ign/screenreader-worker/pull/232";
const MERGE = { url: PULL, at: 5, commit: "abc" };
const merged: WaitsFor = { pullRequest: PULL, until: "merged" };
const released: WaitsFor = { pullRequest: PULL, until: "released" };
const check = (waitsFor: WaitsFor, over: Partial<CheckRecord> = {}): CheckRecord => ({ id: "HEY-33#1", key: "HEY-33", url: null, line: "x", owner: null, runner: "agent", listedAt: 1, state: "open", dueAt: NOW + 10, readAgain: { times: 1, why: "young" }, waitsFor, ...over });
const fileOf = (one: CheckRecord): ChecksFile => ({ checks: { [one.id]: one } });
const NOTHING: EventFacts = { mergeOf: () => undefined, isReleased: () => false };
const MERGED: EventFacts = { mergeOf: () => MERGE, isReleased: () => false };
const RELEASED: EventFacts = { mergeOf: () => MERGE, isReleased: () => true };
const UNMERGED_RELEASED: EventFacts = { mergeOf: () => undefined, isReleased: () => true };
const dueIn = (one: CheckRecord, facts: EventFacts): CheckRecord => dueByEvent(fileOf(one), facts, NOW).checks[one.id];

test("HEY-469: a merge makes the check due now, once, and is remembered", () => {
  const due = dueIn(check(merged), MERGED);
  assert.deepEqual([due.dueAt, due.waitsFor, due.readAgain], [NOW, undefined, { times: 1, why: "young", woke: [waitKey(merged)] }]);
});

testEach("HEY-469: a check stays as it was while nothing it waits for has happened", [
  { name: "not merged", one: check(merged), facts: NOTHING },
  { name: "merged, not released", one: check(released), facts: MERGED },
  { name: "not merged, whatever a release says", one: check(released), facts: UNMERGED_RELEASED },
  { name: "closed", one: check(merged, { state: "passed" }), facts: MERGED },
  { name: "no longer an agent's", one: check(merged, { runner: "ticket" }), facts: MERGED },
  { name: "due already", one: check(merged, { dueAt: NOW }), facts: MERGED },
  { name: "no time", one: check(merged, { dueAt: undefined }), facts: MERGED },
], ({ one, facts: known }) => {
  const file = fileOf(one);
  assert.equal(dueByEvent(file, known, NOW), file);
});

test("HEY-469: a release that holds the merge makes a released wait due", () => {
  assert.equal(dueIn(check(released), RELEASED).dueAt, NOW);
});

test("HEY-469: only a released wait asks for a release reading, and only of a merge the board holds", () => {
  const asked = (one: CheckRecord, mergeOf = MERGED.mergeOf) => awaitedReleases(fileOf(one), mergeOf, NOW);
  assert.deepEqual(asked(check(released)), [MERGE]);
  assert.deepEqual(asked(check(merged)), []);
  assert.deepEqual(asked(check(released), NOTHING.mergeOf), []);
  assert.deepEqual(asked(check(released, { dueAt: NOW })), []);
});

test("HEY-469: the merge of an address in any spelling is found, one that names its commit first", () => {
  const bare = { url: "https://github.com/A11ign/Screenreader-Worker/pull/232/files", at: 1 };
  assert.equal(mergeAmong([bare, MERGE], PULL), MERGE);
  assert.equal(mergeAmong([bare], PULL), bare);
  assert.equal(mergeAmong([MERGE], "https://github.com/a11ign/screenreader-worker/pull/2"), undefined);
});

test("HEY-469: what is waited for is told in words", () => {
  assert.equal(waitWords(merged), "a11ign/screenreader-worker#232 to merge");
  assert.equal(waitWords(released), "a release of a11ign/screenreader-worker that holds #232");
});

testEach("HEY-469: a malformed waitsFor is not read", [
  { name: "null", raw: null },
  { name: "text", raw: PULL },
  { name: "no address", raw: { until: "merged" } },
  { name: "an address that is no pull request", raw: { pullRequest: "https://github.com/a11ign/control/issues/2", until: "merged" } },
  { name: "another event", raw: { pullRequest: PULL, until: "closed" } },
  { name: "an address in a list", raw: { pullRequest: [PULL], until: "merged" } },
], ({ raw }) => {
  assert.equal(waitsForOf(raw), null);
});

test("HEY-469: both forms of a waitsFor are read, and a woken check leaves the others in the file", () => {
  for (const one of [merged, released]) assert.deepEqual(waitsForOf({ ...one, extra: 1 }), one);
  const other = check(released, { id: "HEY-33#2" });
  const file = { checks: { ...fileOf(check(merged)).checks, [other.id]: other } };
  assert.equal(dueByEvent(file, MERGED, NOW).checks[other.id], other);
});

test("HEY-469: a second event that wakes a check keeps the first one remembered", () => {
  const due = dueIn(check(released, { readAgain: { times: 2, why: "young", woke: [waitKey(merged)] } }), RELEASED);
  assert.deepEqual(due.readAgain?.woke, [waitKey(merged), waitKey(released)]);
});
