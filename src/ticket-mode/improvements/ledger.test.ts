/** HEY-642: the ledger of attempts: an interrupted one, a line cut short, and how long a problem waits. */
import assert from "node:assert/strict";
import { appendFileSync, statSync } from "node:fs";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { appendLedger, attemptsOf, ledgerPath, readLedger, refusalOf, WAIT_MS, waitsUntil, weeklyRefusal } from "./ledger.ts";
import type { LedgerLine, Mode, Verdict } from "./ledger.types.ts";
import { listText } from "./text.ts";

const AT = Date.parse("2026-12-01T00:00:00Z");
const PROBLEM = "send-back:acceptance";

const started = (id: string, mode: Mode = "live"): LedgerLine => ({ v: 1, kind: "start", id, at: AT, fingerprint: PROBLEM, patchHash: "p1", base: "b", mode });
const ended = (verdict: Verdict): LedgerLine => ({ v: 1, kind: "end", id: "a", at: AT + 1000, verdict, costUsd: 1.5 });

test("an attempt with no end line is listed as interrupted, and its problem waits from its start", () => {
  const attempts = attemptsOf([started("a")]);
  assert.match(listText(attempts), /a {2}2026-12-01 {2}send-back:acceptance {2}live {2}interrupted {2}cost unknown/);
  assert.equal(waitsUntil(attempts, PROBLEM, AT), AT + WAIT_MS);
});

test("a line cut short is left out, and the next line is still read", () => {
  const stateDirectory = temporaryDirectory("ledger-");
  appendLedger(stateDirectory, started("a"));
  appendFileSync(ledgerPath(stateDirectory), '{"v":1,"kind":"end","id":"a","at":');
  appendLedger(stateDirectory, ended("rejected"));
  assert.deepEqual(readLedger(stateDirectory), [started("a"), ended("rejected")]);
  assert.equal(statSync(ledgerPath(stateDirectory)).mode & 0o777, 0o600);
});

test("an ended attempt whose cost is not known lists it as unknown, never $0", () => {
  const attempts = attemptsOf([started("a"), { v: 1, kind: "end", id: "a", at: AT, verdict: "inconclusive", costUsd: null }]);
  assert.match(listText(attempts), /inconclusive {2}cost unknown$/);
});

test("a line that lacks a field its kind is read for is left out", () => {
  const stateDirectory = temporaryDirectory("ledger-");
  appendLedger(stateDirectory, started("a"));
  const bad = [{ ...ended("rejected"), costUsd: undefined }, { ...started("b"), at: 1e20 }, { ...started("c"), fingerprint: undefined }, { ...started("d"), at: null }, { ...ended("rejected"), kind: "other" }];
  appendFileSync(ledgerPath(stateDirectory), bad.map((line) => `${JSON.stringify(line)}\n`).join(""));
  assert.deepEqual(readLedger(stateDirectory), [started("a")]);
});

test("a problem waits 30 days after a live attempt that was rejected: before, at and after", () => {
  const attempts = attemptsOf([started("a"), ended("rejected")]);
  const until = AT + 1000 + WAIT_MS;
  const another = { fingerprint: PROBLEM, patchHash: "p2" };
  assert.match(String(refusalOf(attempts, another, until - 1)), /waits until 2026-12-31T00:00:01/);
  assert.equal(refusalOf(attempts, another, until), null);
  assert.equal(refusalOf(attempts, another, until + 1), null);
  assert.equal(refusalOf(attempts, { ...another, fingerprint: "send-back:untested" }, AT), null);
});

/** Until when the problem waits after one live attempt ending in `verdict`. */
function waitOf(verdict: Verdict): number | null {
  const lines = [started("a"), ended(verdict)];
  return waitsUntil(attemptsOf(lines), PROBLEM, AT);
}

test("an inconclusive attempt makes its problem wait; a qualified one does not", () => {
  assert.notEqual(waitOf("inconclusive"), null);
  assert.equal(waitOf("qualified"), null);
});

test("the same patch on the same problem is never tried again live", () => {
  const attempts = attemptsOf([started("a"), ended("qualified")]);
  assert.match(String(refusalOf(attempts, { fingerprint: PROBLEM, patchHash: "p1" }, AT + 10 * WAIT_MS)), /already tried on this problem \(attempt a\)/);
});

test("a simulated attempt measured nothing, so it blocks neither its patch nor its problem", () => {
  const attempts = attemptsOf([started("a", "simulated"), ended("simulated"), started("b", "simulated")]);
  assert.equal(refusalOf(attempts, { fingerprint: PROBLEM, patchHash: "p1" }, AT), null);
});

test("a live attempt counts against the week until exactly 7 days after it started", () => {
  const attempts = attemptsOf([started("a"), ended("qualified")]);
  const week = 7 * 86_400_000;
  assert.match(String(weeklyRefusal(attempts, AT + week - 1, 1)), /1 live attempts started in the last 7 days/);
  assert.equal(weeklyRefusal(attempts, AT + week, 1), null);
});
