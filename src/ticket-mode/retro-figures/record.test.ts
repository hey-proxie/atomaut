/** HEY-440: the record `retro` reads, which the pass copies the run log into and adds what the log does not say. */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { markByOperator } from "../queue/run-log.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { at, holderAndWaiter, REPO } from "../wait-days/wait-days-fixture.ts";
import { fingerprintKeyPath, fingerprintOf } from "./fingerprint.ts";
import type { Act } from "./record.test.types.ts";
import { DAY_MS, loadRetroRecord, noteDiskSearch, noteRetro, retroEventsPath } from "./record.ts";

const NOW = at("16:00");

const entry = (key: string, more: Partial<Entry> = {}): Entry => ({ ticket: { key }, repos: ["app"], phase: "running", startedAt: NOW - 60_000, ...more }) as unknown as Entry;
const queueOf = (entries: Entry[], runLog: Queue["runLog"] = {}): Queue => ({ entries, runLog, max: 2, paused: false }) as unknown as Queue;

const poolOf = (stateDirectory: string, queue: Queue = queueOf([])): PoolContext =>
  ({ settings: { stateDir: stateDirectory }, store: { get: () => queue }, now: () => NOW }) as unknown as PoolContext;

const LOG: Queue["runLog"] = { "T-1": [
  { kind: "queued", model: "opus", effort: "high", planFirst: false, at: NOW - 1000 },
  { kind: "needs-you", reason: "r", at: NOW - 900 },
  { kind: "wake", why: "done", wait: "fleetJob 1", accepted: false, at: NOW - 800 },
  { kind: "pr-opened", url: "https://github.com/a11ign/app/pull/1", at: NOW - 700 },
] } as unknown as Queue["runLog"];

const kinds = (stateDirectory: string): string[] => loadRetroRecord(stateDirectory).events.map(({ kind }) => kind);

test("HEY-440: the first pass copies what the run logs hold, a pass with nothing new writes nothing, and a restart writes no line twice", () => {
  const stateDirectory = temporaryDirectory("retro-");
  const queue = queueOf([entry("T-1")], LOG);
  noteRetro(poolOf(stateDirectory), queue, NOW);
  const record = loadRetroRecord(stateDirectory);
  assert.equal(record.begun, NOW);
  assert.deepEqual(record.events.map(({ kind, repos, refused, url }) => [kind, repos, refused, url]), [["queued", ["app"], undefined, undefined], ["needs-you", ["app"], undefined, undefined], ["wake", ["app"], true, undefined], ["pr-opened", ["app"], undefined, "https://github.com/a11ign/app/pull/1"]]);
  const written = readFileSync(retroEventsPath(stateDirectory), "utf8");
  const changed = statSync(retroEventsPath(stateDirectory)).mtimeMs;
  const restarted = poolOf(stateDirectory);
  noteRetro(restarted, queue, NOW + 1000);
  noteRetro(restarted, queue, NOW + 2000);
  assert.equal(readFileSync(retroEventsPath(stateDirectory), "utf8"), written);
  assert.equal(statSync(retroEventsPath(stateDirectory)).mtimeMs, changed);
});

test("HEY-440: a line is kept 35 days and an older one is not copied", () => {
  const stateDirectory = temporaryDirectory("retro-");
  const pool = poolOf(stateDirectory);
  noteRetro(pool, queueOf([], { "T-1": [{ kind: "resumed", at: NOW }] }), NOW);
  noteRetro(pool, queueOf([], { "T-2": [{ kind: "resumed", at: NOW + 37 * DAY_MS }, { kind: "started", at: NOW }] as never }), NOW + 37 * DAY_MS);
  assert.deepEqual(loadRetroRecord(stateDirectory).events.map(({ ticket, kind }) => [ticket, kind]), [["T-2", "resumed"]]);
  assert.equal(loadRetroRecord(stateDirectory).begun, NOW);
});

/** The lines written to stderr while `act` runs that hold `said`. */
function saidBy(act: Act, said = "the record retro reads cannot be kept"): string[] {
  const lines: string[] = [];
  const real = process.stderr.write;
  const isKept = (line: string): boolean => {
    lines.push(line);
    return true;
  };
  process.stderr.write = isKept as typeof real;
  whileKept(act, () => { process.stderr.write = real; });
  return lines.filter((line) => line.includes(said));
}

function whileKept(act: Act, restore: Act): void {
  try {
    act();
  } finally {
    restore();
  }
}

test("HEY-440: a write that fails is said once, stops nothing, and the next pass writes it", () => {
  const stateDirectory = temporaryDirectory("retro-");
  mkdirSync(retroEventsPath(stateDirectory), { recursive: true });
  const pool = poolOf(stateDirectory);
  const said = saidBy(() => {
    noteRetro(pool, queueOf([], LOG), NOW);
    noteRetro(pool, queueOf([], LOG), NOW + 1000);
  });
  assert.equal(said.length, 1, said.join(""));
  rmSync(retroEventsPath(stateDirectory), { recursive: true });
  noteRetro(pool, queueOf([], LOG), NOW + 2000);
  assert.deepEqual(kinds(stateDirectory), ["queued", "needs-you", "wake", "pr-opened"]);
});

test("HEY-440: a run that stands at a dialog is noted once each time it begins, and not again after a restart", () => {
  const stateDirectory = temporaryDirectory("retro-");
  const pool = poolOf(stateDirectory);
  const waiting = queueOf([entry("T-1", { waiting: true })]);
  noteRetro(pool, waiting, NOW);
  noteRetro(pool, waiting, NOW + 1000);
  noteRetro(poolOf(stateDirectory), waiting, NOW + 2000);
  assert.deepEqual(kinds(stateDirectory), ["held-prompt"]);
  noteRetro(pool, queueOf([entry("T-1")]), NOW + 3000);
  noteRetro(pool, waiting, NOW + 4000);
  assert.deepEqual(kinds(stateDirectory), ["held-prompt", "held-prompt"]);
});

test("HEY-440: a declared wait on a fleet job or a ticket is kept from when its worker wrote it, and one already woken is not", () => {
  const stateDirectory = temporaryDirectory("retro-");
  const waits = [{ kind: "fleetJob", id: "1" }, { kind: "fleetFree" }, { kind: "ticket", key: "T-2", until: "done" }, { kind: "session", ask: "a" }];
  const working = { reason: "r", at: NOW - 5000, waits } as unknown as Entry["working"];
  const workingRecord = present(working, "the working record of the test entry");
  noteRetro(poolOf(stateDirectory), queueOf([entry("T-1", { working }), entry("T-3", { working: { ...workingRecord, woke: {} as never } })]), NOW);
  assert.deepEqual(loadRetroRecord(stateDirectory).events.map(({ ticket, on, at: when }) => [ticket, on, when]), [["T-1", "job", NOW - 5000], ["T-1", "ticket", NOW - 5000]]);
});

test("HEY-440: a wait on files is kept with the paths the two runs share", () => {
  const stateDirectory = temporaryDirectory("retro-");
  noteRetro(poolOf(stateDirectory), holderAndWaiter({ merged: false, since: at("15:30") }), NOW);
  const found = loadRetroRecord(stateDirectory).events.filter(({ kind }) => kind === "files-wait");
  assert.deepEqual(found.map(({ ticket, holder, at: when, paths }) => [ticket, holder, when, paths]), [["A11-229", "A11-232", at("15:30"), [`${REPO}:package.json`]]]);
});

test("HEY-440: a wait on files that names another holder than the run now waits on is not kept", () => {
  const stateDirectory = temporaryDirectory("retro-");
  const queue = holderAndWaiter({ merged: false, since: at("15:30") });
  const stale = queue.entries.map((each) => (each.waitSince === undefined ? each : { ...each, waitSince: { ...each.waitSince, on: "A11-1" } }));
  noteRetro(poolOf(stateDirectory), { ...queue, entries: stale }, NOW);
  assert.deepEqual(loadRetroRecord(stateDirectory).events.filter(({ kind }) => kind === "files-wait"), []);
});

test("HEY-440: a read notice is kept for each live run of its unit", () => {
  const stateDirectory = temporaryDirectory("retro-");
  writeFileSync(`${stateDirectory}/unused`, "");
  const pool = poolOf(stateDirectory, queueOf([entry("T-1"), entry("T-2"), entry("T-3", { phase: "finished" })]));
  noteDiskSearch(pool, runUnitName("T-1"));
  assert.deepEqual(loadRetroRecord(stateDirectory).events.map(({ ticket, kind }) => [ticket, kind]), [["T-1", "disk-search"]]);
});

test("HEY-636: a requeue's line says why, and no other line does", () => {
  const stateDirectory = temporaryDirectory("retro-");
  const log = { "T-1": [{ kind: "requeued", why: "retry", at: NOW - 100 }, { kind: "resumed", at: NOW }] } as unknown as Queue["runLog"];
  noteRetro(poolOf(stateDirectory), queueOf([entry("T-1")], log), NOW);
  assert.deepEqual(loadRetroRecord(stateDirectory).events.map(({ kind, why }) => [kind, why]), [["requeued", "retry"], ["resumed", undefined]]);
});

const QUESTION = "reserved to the person — may TANTIVY-9 be renamed to Marigold for Ada Lovelace <ada@example.org>?";

test("HEY-636: no text of a question, an answer or what was typed reaches the file, and the key of its fingerprint is its owner's alone", () => {
  const stateDirectory = temporaryDirectory("retro-");
  const log = { "T-1": [
    { kind: "needs-you", reason: QUESTION, at: NOW - 400 },
    { kind: "pane-input", by: "person", sent: "yes, Marigold", at: NOW - 300 },
    { kind: "pane-input", by: "board", sent: "resume", at: NOW - 250 },
    { kind: "answered", by: "answer", at: NOW - 200 },
    { kind: "auto-answered", answer: "Marigold is fine", confidence: 1, sources: ["Marigold"], at: NOW - 100 },
  ] } as unknown as Queue["runLog"];
  noteRetro(poolOf(stateDirectory), queueOf([entry("T-1")], log), NOW);
  const written = readFileSync(retroEventsPath(stateDirectory), "utf8");
  assert.doesNotMatch(written, /Marigold|renamed|Lovelace|example\.org|TANTIVY|reserved|resume/);
  assert.deepEqual(kinds(stateDirectory), ["needs-you", "pane-input", "answered", "auto-answered"]);
  assert.match(present(loadRetroRecord(stateDirectory).events[0].fingerprint, "the fingerprint"), /^[\da-f]{32}$/);
  assert.equal(statSync(fingerprintKeyPath(stateDirectory)).mode & 0o777, 0o600);
  assert.equal(loadRetroRecord(stateDirectory).personSince, NOW);
});

test("HEY-636: a round a person's word queued and a retry the board made say so", () => {
  const stateDirectory = temporaryDirectory("retro-");
  const log = { "T-1": [
    { kind: "round", cause: "asked", reason: null, at: NOW - 300 }, { kind: "round", cause: "checks", reason: null, at: NOW - 200 }, { kind: "requeued", why: "retry", by: "board", at: NOW - 100 },
  ] } as unknown as Queue["runLog"];
  noteRetro(poolOf(stateDirectory), queueOf([entry("T-1")], log), NOW);
  assert.deepEqual(loadRetroRecord(stateDirectory).events.map(({ by }) => by), ["person", undefined, "board"]);
});

test("HEY-636: a fingerprint is the keyed hash of the words in lower case, their ticket keys, numbers and extra spacing gone", () => {
  const words = "money, access or security — rotate the key of in days?";
  assert.equal(fingerprintOf("k", "money, access or security —  Rotate the key of T-12 in 3 days?"), createHmac("sha256", "k").update(words).digest("hex").slice(0, 32));
});

test("HEY-636: the same question of another ticket and number has one fingerprint, another question another, and a card off the list none", () => {
  const key = "k";
  const first = fingerprintOf(key, "money, access or security —   Rotate the key of T-12 in 3 days?");
  assert.equal(fingerprintOf(key, "money, access or security — rotate the key of HEY-9 in 14 days?"), first);
  assert.notEqual(fingerprintOf(key, "money, access or security — delete the key of T-12 in 3 days?"), first);
  assert.notEqual(fingerprintOf(key, "legal or licensing — rotate the key of T-12 in 3 days?"), first);
  assert.notEqual(fingerprintOf("another", "money, access or security — rotate the key of T-12 in 3 days?"), first);
  assert.equal(fingerprintOf(key, "Off the escalation list: rotate the key?"), undefined);
});

test("HEY-636: a key that cannot be read is said once, keeps no fingerprint and stops no other line", () => {
  const stateDirectory = temporaryDirectory("retro-");
  mkdirSync(fingerprintKeyPath(stateDirectory), { recursive: true });
  const pool = poolOf(stateDirectory);
  const lines = saidBy(() => {
    noteRetro(pool, queueOf([], LOG), NOW);
    noteRetro(pool, queueOf([], LOG), NOW + 1000);
  }, "repeated escalations are not counted");
  assert.equal(lines.length, 1, lines.join(""));
  assert.deepEqual(kinds(stateDirectory), ["queued", "needs-you", "wake", "pr-opened"]);
});

test("HEY-636: a record from before what a person did was kept says from when it is, once, and a prune keeps it", () => {
  const stateDirectory = temporaryDirectory("retro-");
  mkdirSync(dirname(retroEventsPath(stateDirectory)), { recursive: true });
  writeFileSync(retroEventsPath(stateDirectory), `${JSON.stringify({ kind: "begun", at: NOW - DAY_MS })}\n`);
  assert.equal(loadRetroRecord(stateDirectory).personSince, undefined);
  noteRetro(poolOf(stateDirectory), queueOf([]), NOW);
  noteRetro(poolOf(stateDirectory), queueOf([]), NOW + 1000);
  const { begun, personSince } = loadRetroRecord(stateDirectory);
  assert.deepEqual([begun, personSince], [NOW - DAY_MS, NOW]);
  assert.equal(readFileSync(retroEventsPath(stateDirectory), "utf8").split("\n").filter(Boolean).length, 2);
  const pool = poolOf(stateDirectory);
  noteRetro(pool, queueOf([], { "T-1": [{ kind: "resumed", at: NOW }] }), NOW);
  noteRetro(pool, queueOf([], { "T-2": [{ kind: "resumed", at: NOW + 37 * DAY_MS }] }), NOW + 37 * DAY_MS);
  assert.equal(loadRetroRecord(stateDirectory).personSince, NOW);
});

test("HEY-636: what the operator run did is kept as the board's", () => {
  const stateDirectory = temporaryDirectory("retro-");
  const queue = queueOf([entry("T-1")], { "T-1": [{ kind: "answered", by: "respond", at: NOW - 300 }, { kind: "round", cause: "asked", reason: null, at: NOW - 100 }, { kind: "requeued", why: "retry", at: NOW - 50 }] } as unknown as Queue["runLog"]);
  noteRetro(poolOf(stateDirectory), markByOperator(queue, "T-1", NOW - 300), NOW);
  assert.deepEqual(loadRetroRecord(stateDirectory).events.map(({ by }) => by), ["board", "board", "board"]);
  assert.equal(markByOperator(queue, "T-1", NOW), queue);
});
