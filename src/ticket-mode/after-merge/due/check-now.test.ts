import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../../lib/test-each.ts";
import type { CheckRecord, ChecksFile } from "../checks.ts";
import { checkNow } from "./check-now.ts";

const NOW = 1_000_000;
const WAITS = { pullRequest: "https://github.com/a11ign/control/pull/9", until: "merged" } as const;
const check = (over: Partial<CheckRecord> = {}): CheckRecord => ({ id: "HEY-33#1", key: "HEY-33", url: null, line: "x", owner: null, runner: "agent", listedAt: 1, state: "open", dueAt: NOW + 1, readAgain: { times: 2, why: "young" }, waitsFor: WAITS, ...over });
const fileOf = (one: CheckRecord): ChecksFile => ({ checks: { [one.id]: one } });

test("HEY-469: check_now makes a postponed check due now, keeps its count of reads, drops its wait and records who asked", () => {
  const answer = checkNow(fileOf(check()), "HEY-33#1", { now: NOW, who: "Dana" });
  assert.ok(answer.ok);
  const due = answer.file.checks["HEY-33#1"];
  assert.deepEqual([due.dueAt, due.readAgain, due.waitsFor, due.calledNow], [NOW, { times: 2, why: "young" }, undefined, { at: NOW, who: "Dana" }]);
  assert.equal(answer.check, due);
});

test("HEY-469: check_now without a name records none, and takes a window's wait and a check routed to a runner", () => {
  const answer = checkNow(fileOf(check({ readAgain: undefined, needs: { capability: "mac", why: "x", routedTo: "here" } })), "HEY-33#1", { now: NOW });
  assert.ok(answer.ok);
  assert.deepEqual(answer.check.calledNow, { at: NOW });
});

testEach("HEY-469: check_now refuses by name and changes nothing", [
  { name: "no such check", over: { id: "HEY-9#1" }, status: 404, sentence: "no After-merge check HEY-33#1" },
  { name: "closed", over: { state: "passed", closedBy: "agent", result: "seen" }, status: 409, sentence: "HEY-33#1 is already passed, closed by a verifier run: seen" },
  { name: "a board check", over: { runner: "board" }, status: 409, sentence: "HEY-33#1 is the board's check, which the board watches itself" },
  { name: "a ticket check", over: { runner: "ticket" }, status: 409, sentence: "HEY-33#1 waits for the follow-up ticket that does its work, not for a time" },
  { name: "a person's check", over: { runner: "person" }, status: 409, sentence: "HEY-33#1 is a person's check, which no verifier run takes" },
  { name: "a retired session check", over: { runner: "session" }, status: 409, sentence: "HEY-33#1 is a person's check, which no verifier run takes" },
  { name: "parked", over: { needs: { capability: "mac", why: "x" } }, status: 409, sentence: "HEY-33#1 waits for the capability mac, not for a time" },
  { name: "no time", over: { dueAt: undefined }, status: 409, sentence: "HEY-33#1 waits for no time; it starts once its change is installed and a place is free" },
  { name: "due, no run", over: { dueAt: NOW }, status: 409, sentence: "HEY-33#1 is due already, and no verifier run holds it yet" },
  { name: "due, held", over: { dueAt: NOW - 1, verifier: { run: "c1", tries: 1 } }, status: 409, sentence: "HEY-33#1 is due already, and a verifier run holds it" },
] as const, ({ over, status, sentence }) => {
  const file = fileOf(check(over as Partial<CheckRecord>));
  const before = structuredClone(file);
  assert.deepEqual(checkNow(file, "HEY-33#1", { now: NOW }), { ok: false, status, error: sentence });
  assert.deepEqual(file, before);
});

test("HEY-469: check_now leaves every other check in the file as it was", () => {
  const other = check({ id: "HEY-33#2" });
  const asked = checkNow({ checks: { "HEY-33#1": check(), "HEY-33#2": other } }, "HEY-33#1", { now: NOW });
  assert.equal(asked.ok && asked.file.checks["HEY-33#2"], other);
});
