/** module: HEY-493 -- the rule that parks a person's After-merge check */
import assert from "node:assert/strict";

import { testEach } from "../../../lib/test-each.ts";
import type { CheckRecord, ChecksFile } from "../check-record.types.ts";
import { EVIDENCE_CHARS } from "../checks.ts";
import { isParked, parkCheck } from "./park.ts";
import type { ParkRequest } from "./park.types.ts";

const NOW = Date.parse("2026-12-27T23:30:00Z");
const ID = "HEY-7#1";
const PERSON: CheckRecord = { id: ID, key: "HEY-7", url: null, line: "x", owner: null, runner: "person", escalation: "legal", listedAt: 1, state: "open" };
const fileOf = (over: Partial<CheckRecord> = {}): ChecksFile => ({ checks: { [ID]: { ...PERSON, ...over } } });
const ASKED: ParkRequest = { result: "later", evidence: "waits for the release", until: "2027-01-15", by: "person" };
const park = (file: ChecksFile, over: Partial<ParkRequest> = {}, id = ID) => parkCheck(file, id, { request: { ...ASKED, ...over }, now: NOW });

const DATE = "until must be a date, such as 2027-01-15";
const EARLY = "until must be a day after today (2026-12-27, UTC)";

testEach("HEY-493: a day or a reason that will not do is refused with its words", [
  { name: "no day", over: { until: undefined }, words: DATE },
  { name: "a day that is not text", over: { until: 20_270_115 }, words: DATE },
  { name: "a time", over: { until: "2027-01-15T00:00:00Z" }, words: DATE },
  { name: "a month of 13", over: { until: "2027-13-01" }, words: DATE },
  { name: "a day that would roll over", over: { until: "2027-02-30" }, words: DATE },
  { name: "yesterday", over: { until: "2026-12-26" }, words: EARLY },
  { name: "today", over: { until: "2026-12-27" }, words: EARLY },
  { name: "day 91", over: { until: "2027-03-28" }, words: "until must be at most 90 days on, by 2027-03-27" },
  { name: "a blank reason", over: { evidence: "  " }, words: "evidence must say, in one line, why the check waits" },
  { name: "a reason on two lines", over: { evidence: "a\nb" }, words: "evidence must be one line" },
  { name: "a reason too long", over: { evidence: "x".repeat(EVIDENCE_CHARS + 1) }, words: `evidence must be at most ${EVIDENCE_CHARS} characters` },
  { name: "a verifier run", over: { by: "agent" as const }, words: "only a person parks a check: a verifier run ends read-again" },
], ({ over, words }) => {
  assert.deepEqual(park(fileOf(), over), { ok: false, status: 400, error: words });
});

testEach("HEY-493: tomorrow and day 90 are taken, and the check comes back at 00:00 UTC of the day", [
  { name: "tomorrow", until: "2026-12-28" },
  { name: "day 90", until: "2027-03-27" },
], ({ until }) => {
  const parked = park(fileOf(), { until });
  assert.ok(parked.ok);
  const back = Date.parse(`${until}T00:00:00Z`);
  assert.deepEqual([parked.check.dueAt, isParked(parked.check, back - 1), isParked(parked.check, back)], [back, true, false]);
});

testEach("HEY-493: only a person's open check on an item of the list is parked", [
  { name: "an agent's", over: { runner: "agent" as const }, words: `${ID} is an agent's check, which only a verifier run postpones` },
  { name: "an agent's parked on a capability", over: { runner: "agent" as const, needs: { capability: "agents-host", why: "x" } }, words: `${ID} is an agent's check, which only a verifier run postpones` },
  { name: "a board's", over: { runner: "board" as const }, words: `${ID} is the board's check, which the board watches itself` },
  { name: "a ticket's", over: { runner: "ticket" as const }, words: `${ID} waits for the follow-up ticket that does its work` },
  { name: "a retired session's", over: { runner: "session" as const }, words: `${ID} is on no item of the escalation list, so it waits on no person and cannot be parked` },
  { name: "a person's on no item", over: { escalation: undefined }, words: `${ID} is on no item of the escalation list, so it waits on no person and cannot be parked` },
  { name: "a closed one", over: { state: "passed" as const, closedBy: "person" as const, result: "seen" }, words: `${ID} is already passed, closed by a person: seen` },
], ({ over, words }) => {
  assert.deepEqual(park(fileOf(over), {}), { ok: false, status: 409, error: words });
});

testEach("HEY-493: an unknown check is not parked", [{ name: "unknown", id: "HEY-9#1" }], ({ id }) => {
  assert.deepEqual(park(fileOf(), {}, id), { ok: false, status: 404, error: "no After-merge check HEY-9#1" });
});

testEach("HEY-493: a park leaves every other check on file as it was", [{ name: "two checks" }], () => {
  const other: CheckRecord = { ...PERSON, id: "HEY-8#1", key: "HEY-8" };
  const parked = park({ checks: { ...fileOf().checks, [other.id]: other } });
  assert.ok(parked.ok);
  assert.deepEqual(Object.keys(parked.file.checks), [ID, other.id]);
  assert.equal(parked.file.checks[other.id], other);
});

testEach("HEY-493: parking again replaces the date and the reason, counts the park, and starts the 7 days again", [{ name: "twice" }], () => {
  const first = park(fileOf({ sentAt: 5, overdueAt: 9 }), { who: "Dana" });
  assert.ok(first.ok);
  assert.deepEqual([first.check.readAgain, first.check.sentAt, first.check.overdueAt], [{ times: 1, why: "waits for the release", who: "Dana" }, undefined, undefined]);
  const second = park(first.file, { until: "2027-02-01", evidence: "  still held  " });
  assert.ok(second.ok);
  assert.deepEqual([second.check.dueAt, second.check.readAgain], [Date.parse("2027-02-01"), { times: 2, why: "still held" }]);
});

testEach("HEY-493: a record without the fields of a park, or not the person's, is not parked", [
  { name: "no reason", over: { dueAt: NOW + 1 } },
  { name: "no time", over: { readAgain: { times: 1, why: "x" } } },
  { name: "an agent's postponed", over: { runner: "agent" as const, dueAt: NOW + 1, readAgain: { times: 1, why: "x" } } },
  { name: "no item of the list", over: { escalation: "lunch", dueAt: NOW + 1, readAgain: { times: 1, why: "x" } } },
  { name: "closed", over: { state: "passed" as const, dueAt: NOW + 1, readAgain: { times: 1, why: "x" } } },
], ({ over }) => {
  assert.equal(isParked({ ...PERSON, ...over }, NOW), false);
});
