import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { advance, BLOCKING_FILE, blockingImpactTick, escalationText, holdingsOf, LOCK_GRIDLOCK_KIND, parseRecord } from "../blocking-impact.ts";
import type { Incident } from "../blocking-impact.ts";
import type { BlockingRecord } from "../index.types.ts";
import { FAILURE_LEDGER_FILE, parseFailureLedger, repeatsIn } from "../failures/failure-ledger.ts";
import { behind, escalationAnHourLater, inScratch, keyedResolver, ledgerOf, MINUTE, resolve, T0, tickAt, tickThrough } from "./blocking-impact-fixture.ts";
import type { AdvanceTick } from "./live-tick.types.ts";

test("the live tick records the incident once, comments on the held row for the incident and for its escalation, wakes the holder once, escalates once, and prints each holder's count", () => {
  inScratch((directory) => {
    const seen = { comments: [] as [number, string][], log: [] as string[] };
    assert.deepEqual(tickThrough(directory, { from: 0, to: 25, count: 5 }, seen), [], "25 minutes is under the line");
    const orders = tickThrough(directory, { from: 30, to: 90, count: 5 }, seen);
    assert.deepEqual(orders.map((o) => o.session), ["worker-a", "product-manager"], "one wake across an hour of ticks, and one escalation at 60 minutes");
    assert.equal(orders[0].cause, "ready-row-unclaimable");
    assert.deepEqual(seen.comments.map(([row]) => row), [100, 100], "a row write for the incident and one for the escalation, both on row 100");
    assert.match(seen.comments[1][1], /lock-gridlock-escalated: worker-a since/);
    const ledger = parseFailureLedger(readFileSync(join(directory, FAILURE_LEDGER_FILE), "utf8"));
    assert.deepEqual(ledger.map((entry) => entry.classKey), [LOCK_GRIDLOCK_KIND], "one ledger event under the class key: the escalation writes none");
    assert.ok(seen.log.some((line) => /worker-a shelves 5 rows behind #100: #1001 #1002 #1003 #1004 #1005/.test(line)), `the count is printed: ${seen.log.join(" | ")}`);
    assert.ok(existsSync(join(directory, BLOCKING_FILE)));
  });
});

test("positive control: an episode fired at 30 with 5 rows still shelved at 60 raises ONE product-manager order at 60, and none at 61 or 62", () => {
  inScratch((directory) => {
    const seen = { comments: [] as [number, string][], log: [] as string[] };
    assert.deepEqual(tickThrough(directory, { from: 0, to: 55, count: 5 }, seen).map((o) => o.session), ["worker-a"], "the holder's wake at 30, and nothing else before 60");
    const at60 = tickAt({ dir: directory, minute: 60, count: 5, seen });
    assert.deepEqual(at60.map((o) => o.session), ["product-manager"], "positive control: one escalation at 60 minutes");
    assert.equal(at60[0].cause, "ready-row-unclaimable");
    assert.equal(at60[0].causeKey, `product-manager/lock-gridlock/worker-a-${T0}-escalated`);
    assert.match(at60[0].prompt, /escalation of the wake already sent to worker-a/);
    assert.deepEqual(tickAt({ dir: directory, minute: 61, count: 5, seen }), [], "the next tick makes none");
    assert.deepEqual(tickAt({ dir: directory, minute: 62, count: 5, seen }), [], "nor the one after");
    assert.deepEqual(seen.comments.map(([row]) => row), [100, 100], "the row write for the incident, and one for the escalation");
    assert.match(seen.comments[1][1], /lock-gridlock-escalated: worker-a since/);
    const ledger = ledgerOf(directory);
    assert.deepEqual(ledger.map((entry) => entry.classKey), [LOCK_GRIDLOCK_KIND], "the escalation writes no ledger line: still one occurrence");
  });
});

test("negative: at 59 minutes no escalation is raised", () => {
  inScratch((directory) => {
    const seen = { comments: [] as [number, string][], log: [] as string[] };
    const orders = [...tickThrough(directory, { from: 0, to: 55, count: 5 }, seen), ...tickAt({ dir: directory, minute: 59, count: 5, seen })];
    assert.deepEqual(orders.map((o) => o.session), ["worker-a"], "59 minutes is under the escalation line");
  });
});

test("negative: at 61 minutes with only 4 rows shelved, no escalation is raised", () => {
  inScratch((directory) => {
    const seen = { comments: [] as [number, string][], log: [] as string[] };
    tickThrough(directory, { from: 0, to: 55, count: 5 }, seen);
    assert.deepEqual(tickAt({ dir: directory, minute: 61, count: 4, seen }), [], "4 rows is under the row line, so the episode ends and nothing is escalated");
    assert.equal(seen.comments.length, 1, "only the incident's row write, from minute 30");
  });
});

test("negative: a gap past MAX_TICK_GAP_MS restarts the clock, so the tick at 61 after the gap escalates nothing", () => {
  inScratch((directory) => {
    const seen = { comments: [] as [number, string][], log: [] as string[] };
    assert.deepEqual(tickThrough(directory, { from: 0, to: 30, count: 5 }, seen).map((o) => o.session), ["worker-a"]);
    assert.deepEqual(tickAt({ dir: directory, minute: 61, count: 5, seen }), [], "31 minutes unobserved: a new episode that has lasted none of them");
  });
});

test("a record with no escalated key reads false, and its fired episode escalates once", () => {
  const { holdings } = holdingsOf(behind(100, 5), resolve);
  let record: BlockingRecord | null = null;
  const escalations: Incident[] = [];
  for (let minute = 0; minute <= 61; minute += 1) {
    record = advanceCollectingEscalations(record, { now: T0 + minute * MINUTE, holdings }, escalations);
    if (minute === 31) assertFiredThenDropEscalatedKey(record);
  }
  assert.equal(escalations.length, 1, "absent reads as not escalated: one escalation at 60");
  assert.equal(escalations[0].minutes, 60);
  assert.equal(record?.episodes["worker-a"].escalated, true, "and the flag is now set, so it is once");
});

test("the escalation names the holder, its row, the shelved rows, the minutes, the pull request's state, and the three ways out in order", () => {
  const incident: Incident = { holder: "worker-a", since: T0, minutes: 60, rows: [1001, 1002, 1003, 1004, 1005], heldRows: [100] };
  const text = escalationText(incident, { pr: "300", review: "APPROVED" });
  assert.match(text, /escalation of the wake already sent to worker-a/);
  assert.ok(text.includes("row #100 ") && text.includes("(#1001 #1002 #1003 #1004 #1005)"), "the held row, and the shelved rows as they are listed");
  assert.ok(text.includes("worker-a's pull request 300 has review decision APPROVED"), "the holder's pull request state");
  const [one, two, three] = ["(1)", "(2)", "(3)"].map((mark) => text.indexOf(mark));
  assert.ok(one >= 0 && one < two && two < three, "the three ways out, in order");
  assert.match(text, /releases no claim/);
  assert.match(escalationText(incident, undefined), /worker-a has no open pull request the gate could read/, "a holder with no pull request the gate can read");
});

test("the escalation reads the holder's pull request and its review decision through the real resolver", () => {
  inScratch((directory) => {
    const open = { rows: [{ number: 100, session: "worker-a" }], prs: [{ number: 300, session: "worker-a", closes: [100], reviewDecision: "APPROVED" }] };
    const orders = [];
    for (let minute = 0; minute <= 60; minute += 5) {
      orders.push(...blockingImpactTick({ blocked: behind(100, 5), resolve: keyedResolver(open), stateDir: directory, now: T0 + minute * MINUTE, comment: () => {}, log: () => {} }));
    }
    const escalation = orders.find((o) => o.session === "product-manager");
    assert.ok(escalation, "the escalation is raised at 60");
    assert.match(escalation.prompt, /worker-a's pull request #300 has review decision APPROVED/);
  });
});

test("the escalation says the holder has no pull request the gate can read when its only pull request closes another row", () => {
  inScratch((directory) => {
    const open = { rows: [{ number: 100, session: "worker-a" }], prs: [{ number: 300, session: "worker-a", closes: [999], reviewDecision: "APPROVED" }] };
    const escalation = escalationAnHourLater(directory, open);
    assert.ok(escalation, "the escalation is raised at 60");
    assert.match(escalation.prompt, /worker-a has no open pull request the gate could read/);
  });
});

test("two episodes of one holder are two ledger refs, which is what makes the class a repeat", () => {
  inScratch((directory) => {
    const seen = { comments: [] as [number, string][], log: [] as string[] };
    tickThrough(directory, { from: 0, to: 35, count: 5 }, seen);
    tickAt({ dir: directory, minute: 40, count: 1, seen });
    tickThrough(directory, { from: 45, to: 80, count: 5 }, seen);
    const entries = parseFailureLedger(readFileSync(join(directory, FAILURE_LEDGER_FILE), "utf8"));
    assert.equal(entries.length, 2);
    assert.deepEqual(repeatsIn(entries, { windowMs: 24 * 60 * MINUTE, now: T0 + 80 * MINUTE }).map((r) => r.classKey), [LOCK_GRIDLOCK_KIND]);
  });
});

test("a record that cannot be written is reported and writes no row comment", () => {
  inScratch((directory) => {
    const seen = { comments: [] as [number, string][], log: [] as string[] };
    const orders = blockingImpactTick({ blocked: behind(100, 5), resolve, stateDir: directory, now: T0, write: () => { throw new Error("disk full"); }, comment: (r, b) => { seen.comments.push([r, b]); }, log: (message) => { seen.log.push(message); } });
    assert.deepEqual(orders, [], "one tick is no episode");
    const record = advance(null, { now: T0, holdings: holdingsOf(behind(100, 5), resolve).holdings }).record;
    const open = { ...record, at: T0 + 31 * MINUTE - MINUTE };
    const later = blockingImpactTick({ blocked: behind(100, 5), resolve, stateDir: directory, now: T0 + 31 * MINUTE, read: () => JSON.stringify(open), write: () => { throw new Error("disk full"); },
      comment: (r, b) => { seen.comments.push([r, b]); }, log: (message) => { seen.log.push(message); } });
    assert.equal(later.length, 1, "the order still goes");
    assert.deepEqual(seen.comments, [], "the row comment would repeat every tick, so it waits for a record that holds");
    assert.ok(seen.log.some((message) => /was not written \(disk full\)/.test(message)));
  });
});

test("an unreadable record is reported and starts afresh, and a refused row write does not stop the order", () => {
  inScratch((directory) => {
    const log: string[] = [];
    const orders = blockingImpactTick({ blocked: behind(100, 5), resolve, stateDir: directory, now: T0, read: () => "not json", log: (message) => { log.push(message); } });
    assert.deepEqual(orders, []);
    assert.ok(log.some((message) => /could not be read/.test(message)), "a corrupt file is said, not mistaken for a first tick");
    assert.throws(() => parseRecord("{}"));
  });
  inScratch((directory) => {
    const log: string[] = [];
    const refused = { comments: [] as [number, string][], log };
    assert.deepEqual(tickThrough(directory, { from: 0, to: 25, count: 5 }, refused), []);
    const second = blockingImpactTick({ blocked: behind(100, 5), resolve, stateDir: directory, now: T0 + 30 * MINUTE, comment: () => { throw new Error("rate limited"); }, log: (message) => { log.push(message); } });
    assert.equal(second.length, 1);
    assert.ok(log.some((message) => /row write on #100 was refused \(rate limited\)/.test(message)));
  });
});

function advanceCollectingEscalations(record: BlockingRecord | null, tick: AdvanceTick, escalations: Incident[]): BlockingRecord {
  const step = advance(record, tick);
  escalations.push(...step.escalations);
  return step.record;
}

function assertFiredThenDropEscalatedKey(record: BlockingRecord): void {
  assert.equal(record.episodes["worker-a"].fired, true, "the episode fired at 30");
  const episode = record.episodes["worker-a"];
  delete episode.escalated;
  assert.equal("escalated" in episode, false, "a record written before the key existed");
}
