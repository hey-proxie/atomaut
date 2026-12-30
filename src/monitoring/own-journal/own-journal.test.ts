/** HEY-321: a board with no monitoring store counts its own host's journal by the rules the store's lines are made with. */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { parse } from "yaml";

import { scopeNameOf } from "../../break-check/one-run/scope-name.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { MONITORING_DIR } from "../journal.ts";
import { NOT_ERRORS, STILL_ERRORS, WARNINGS } from "../line-cases.test.support.ts";
import { EVENT_CASES } from "../line-cases/event-cases.test.support.ts";
import { TERMINAL_FAILED, TERMINAL_RECOVERED } from "../line-cases/journal-messages.test.support.ts";
import { MEMORY_KILLS, memoryKillLines } from "../line-cases/memory-kills.test.support.ts";
import { lineWith, MADE_UP_SECRETS, MORE_SECRET_LINES } from "../secrets.test.support.ts";
import type { VectorTemplate } from "./own-journal.types.ts";
import { endOf } from "./reader.ts";
import { EVENT_IDS, JOB_LINE_IDS, KILL_RULES, kindOf, memoryKillOf, SHAPE_RULES, shapeOf } from "./rules.ts";
import { JournalTally } from "./tally.ts";

const SINCE = Date.parse("2026-12-23T00:00:00Z");
const FAILED = "d9b373ed55a64feb8242e02dbe79a49c";
const RESTART = "5eb03494b6584870a536b337290809b3";
const REPLACEMENT_CHARACTER = "\u{FFFD}";

const record = (fields: Record<string, unknown>, minute = 0): string =>
  JSON.stringify({ _HOSTNAME: "agents", __REALTIME_TIMESTAMP: String((SINCE + minute * 60_000) * 1000), ...fields });

const said = (unit: string, message: unknown, more: Record<string, string> = {}) => record({ _SYSTEMD_USER_UNIT: unit, MESSAGE: message, ...more });

const event = (unit: string, id: string, minute: number) => record({ UNIT: unit, MESSAGE_ID: id, MESSAGE: "x" }, minute);

const errorCount = (records: readonly string[]): number => tallyOf(records).errors.reduce((sum, row) => sum + row.total, 0);

function tallyOf(records: readonly string[], unit?: string) {
  const tally = new JournalTally({ sinceMs: SINCE, unit }, "agents");
  for (const line of records) tally.add(line);
  return tally.read();
}

test("failed and restarted units are counted, the most failed first, with the last time", () => {
  const read = tallyOf([event("once.service", FAILED, 1), event("twice.service", FAILED, 2), event("twice.service", FAILED, 5), event("twice.service", RESTART, 3), event("again.service", RESTART, 4)]);
  assert.deepEqual(read.failedUnits, [
    { host: "agents", unit: "twice.service", failed: 2, restarts: 1, last: "2026-12-23T00:05:00.000Z" },
    { host: "agents", unit: "once.service", failed: 1, restarts: 0, last: "2026-12-23T00:01:00.000Z" },
    { host: "agents", unit: "again.service", failed: 0, restarts: 1, last: "2026-12-23T00:04:00.000Z" },
  ]);
  assert.equal(read.ownHost, "agents");
});

test("lines that differ only in numbers and ids are one row, and a coded line is counted under its code", () => {
  const variants = [
    "run 17 of 3f2a9c4e-7b1e-4c2a-9d3f-1a2b3c4d5e11 failed at 2026-12-23T01:02:03Z from 192.0.2.7 (commit 9b1c, 0x1F, deadbeef) after 12ms",
    "run 4 of 0f3a9c12-1111-4222-8333-444455556666 failed at 2026-12-22T23:59:59Z from 198.51.100.23 (commit 4d2e, 0xab, cafebabe) after 9000ms",
  ];
  const coded = ["HEY-1 crashed error=run-crashed", "another way to say it error=run-crashed ticket=HEY-2 run=abc"];
  const read = tallyOf([...variants, ...coded, ...coded].map((line) => said("a.service", line)));
  assert.deepEqual(read.errors.map(({ kind, total }) => [kind, total]).map(([kind, total]) => [String(kind).slice(0, 15), total]), [["error=run-crash", 4], ["run <N> of <UUI", 2]]);
  assert.equal(read.errors[1]?.example, variants[0]);
  assert.equal(kindOf("fe80::1 and 2001:db8::2:1 refused"), "<IP> and <IP> refused");
  assert.notEqual(kindOf("cannot open the cache"), kindOf("cannot open the database"));
});

test("the lists stop at the store's limits, and a unit filter keeps that unit only", () => {
  const records = Array.from({ length: 40 }, (_, index) => `u${index}.service`).map((unit) => record({ UNIT: unit, MESSAGE_ID: FAILED, MESSAGE: "it failed" }));
  const read = tallyOf(records);
  assert.deepEqual([read.failedUnits.length, read.errors.length], [30, 20]);
  const one = tallyOf(records, "u35.service");
  assert.deepEqual([one.failedUnits.map((row) => row.unit), one.errors.map((row) => row.unit)], [["u35.service"], ["u35.service"]]);
});

test("a line with a secret of each pattern appears nowhere, and a message of bytes is read", () => {
  const secrets = [...Object.entries(MADE_UP_SECRETS).map(([name, secret]) => lineWith(name, secret)), ...MORE_SECRET_LINES];
  const records = secrets.map((line) => record({ UNIT: "s.service", MESSAGE_ID: FAILED, MESSAGE: `error: ${line}` }));
  const bare = secrets.map((line) => said("s.service", [...Buffer.from(line)], { PRIORITY: "3" }));
  const inASentence = records.filter((_, index) => secrets[index] !== MADE_UP_SECRETS["key-body-line"] && secrets[index] !== MADE_UP_SECRETS["key-last-line"]);
  assert.deepEqual(tallyOf([...inASentence, ...bare]).errors, []);
  const read = tallyOf([said("b.service", [...Buffer.from(`cannot read ${REPLACEMENT_CHARACTER}`)])]);
  assert.equal(read.errors[0]?.example, `cannot read ${REPLACEMENT_CHARACTER}`);
});

test("a line that is not JSON is refused without being quoted", () => {
  assert.throws(() => tallyOf(["hunter2 {"]), (error: Error) => error.message === "journalctl wrote a line that is not JSON");
});

test("the shared cases are counted as Vector counts them", () => {
  for (const [unit, line] of NOT_ERRORS) assert.equal(shapeOf({ _SYSTEMD_USER_UNIT: unit }, line).level, "info", `${unit} ${line}`);
  for (const [unit, line] of STILL_ERRORS) assert.equal(shapeOf({ _SYSTEMD_USER_UNIT: unit }, line).level, "error", `${unit} ${line}`);
  for (const [unit, line] of WARNINGS) assert.equal(shapeOf({ _SYSTEMD_USER_UNIT: unit }, line).level, "warn", `${unit} ${line}`);
  assert.deepEqual(tallyOf(WARNINGS.map(([unit, line]) => said(unit, line))).errors, [], "a warning is not counted as an error");
  for (const { name, fields, event, level, unit } of EVENT_CASES) assert.deepEqual(shapeOf(fields, fields.message ?? ""), { unit, event, level }, name);
});

test("every expression and message id of vector.yaml.in's shape is one of these rules, and the reverse", () => {
  const template = readFileSync(`${MONITORING_DIR}/vector/vector.yaml.in`, "utf8").replace("@HOLDS_NO_SECRET@", "true");
  const shape = (parse(template) as VectorTemplate).transforms.shape.source;
  const code = shape.split("\n").filter((line) => !line.trimStart().startsWith("#")).join("\n");
  const theirs = code.matchAll(/r'([^']*)'/g).map((match) => match[1]).toArray();
  const ours = Object.values(SHAPE_RULES).map((rule) => `${rule.ignoreCase ? "(?i)" : ""}${rule.source.replaceAll(String.raw`\/`, "/")}`);
  assert.deepEqual([...new Set(theirs)].toSorted(compareCodeUnits), ours.toSorted(compareCodeUnits));
  const kills = (parse(template) as VectorTemplate).transforms.memory_kills.source;
  const killing = kills.matchAll(/r'([^']*)'/g).map((match) => match[1]).toArray();
  const killRules = [...Object.values(KILL_RULES), SHAPE_RULES.memoryKill].map((rule) => rule.source.replaceAll(String.raw`\/`, "/"));
  assert.deepEqual(killing.toSorted(compareCodeUnits), killRules.toSorted(compareCodeUnits));
  const events = shape.matchAll(/\.MESSAGE_ID == "([0-9a-f]+)" \{ event = "([a-z]+)" \}/g).map((match) => [match[1], match[2]]).toArray();
  assert.deepEqual(Object.fromEntries(events), EVENT_IDS);
  const jobLines = /includes\(\[([^\]]*)\], \.MESSAGE_ID\)/.exec(shape)?.[1] ?? "";
  assert.deepEqual(jobLines.matchAll(/[0-9a-f]{32}/g).map((match) => match[0]).toArray(), JOB_LINE_IDS);
});

test("HEY-364: a terminal failure that recovers is no error, and one with no recovery within a minute is", () => {
  const start = Date.parse("2026-12-24T15:54:17.288Z");
  const at = (message: string, afterMs: number) => JSON.stringify({ MESSAGE: message, _SYSTEMD_USER_UNIT: "atomaut-terminal.service", __REALTIME_TIMESTAMP: String((start + afterMs) * 1000) });
  const errorsAfter = (lines: string[], nowMs: number) => {
    const tally = new JournalTally({ sinceMs: 0 }, "agents", () => start + nowMs);
    for (const line of lines) tally.add(line);
    return tally.read().errors.map((error) => [error.total, error.example]);
  };
  const lost = [[1, `machine.local.failed with no recovery within a minute: ${TERMINAL_FAILED}`]];
  assert.deepEqual(errorsAfter([at(TERMINAL_FAILED, 0), at(TERMINAL_RECOVERED, 151)], 120_000), [], "the pair");
  assert.deepEqual(errorsAfter([at(TERMINAL_FAILED, 0)], 59_000), [], "it may yet recover");
  assert.deepEqual(errorsAfter([at(TERMINAL_FAILED, 0)], 60_000), lost, "it did not");
  assert.deepEqual(errorsAfter([at(TERMINAL_FAILED, 0), at(TERMINAL_RECOVERED, 61_000)], 120_000), lost, "it recovered too late");
  assert.deepEqual(errorsAfter([at(TERMINAL_FAILED, 0), at(TERMINAL_FAILED, 50_000)], 61_000), lost, "a failure that repeats is counted from its first");
});

/** The records of the kernel's `lines`, at `minute`, each with the priority the kernel gives it. */
const kernelRecords = (lines: readonly string[], minute = 0): string[] =>
  lines.map((line) => record({ SYSLOG_IDENTIFIER: "kernel", PRIORITY: line.startsWith("Memory") ? "3" : "6", MESSAGE: line }, minute));

test("HEY-439: a memory kill is an error unless the kernel named a scope of break-check just before it", () => {
  for (const [scope, errors] of MEMORY_KILLS) assertKillErrors(scope, errors);
  const [named, killed] = memoryKillLines("atomaut-break-check-1-1.scope");
  assert.equal(errorCount(kernelRecords([killed])), 1, "a kill nothing named");
  const late = [...kernelRecords([named]), ...kernelRecords([killed], 1)];
  assert.equal(errorCount(late), 1, "a kill long after the name");
  const atLimit = [...kernelRecords([named]), ...kernelRecords([killed], 1 / 60)];
  assert.equal(errorCount(atLimit), 1, "a kill as long after the name as the two may lie apart");
});

function assertKillErrors(scope: string, errors: number): void {
  const records = kernelRecords(memoryKillLines(scope));
  assert.equal(errorCount(records), errors, scope);
}

test("HEY-439: only the kernel's own lines are read as its kill, and only networkd's as a missing link", () => {
  const [, killed] = memoryKillLines("b.service");
  assert.equal(memoryKillOf("b.service", killed), null);
  assert.equal(shapeOf({ PRIORITY: "3", SYSLOG_IDENTIFIER: "b" }, killed).level, "error");
  const link = 'Interface "veth0a1" not found.';
  assert.match(link, SHAPE_RULES.containerLink);
  assert.equal(shapeOf({ PRIORITY: "3", _SYSTEMD_UNIT: "b.service" }, link).level, "error");
});

test("HEY-439: every name break-check gives a scope is one the rules judge nothing of", () => {
  for (const unit of [undefined, "agent-org-run-t_HEY_1_worker"]) assertUnjudged(scopeNameOf({ unit, since: 1_798_300_000_000, pid: 12 }, 3));
});

function assertUnjudged(name: string): void {
  assert.match(name, SHAPE_RULES.breakCheckScope);
  assert.match(`,oom_memcg=/user.slice/${name},`, KILL_RULES.stoppedOnPurpose);
}

test("a child that could not be started at all, with no streams, is refused with its error", async () => {
  const child = new EventEmitter();
  const ended = endOf(child as Parameters<typeof endOf>[0]);
  child.emit("error", new Error("spawn EMFILE"));
  await assert.rejects(ended, { message: "spawn EMFILE" });
});

test("HEY-598: a line too long for a pattern to be run on appears nowhere, and the tally goes on", () => {
  const unjudgeable = "ex".repeat(8 * 1024 * 1024);
  const read = tallyOf([said("a.service", unjudgeable, { PRIORITY: "3" }), said("b.service", "it broke", { PRIORITY: "3" })]);
  assert.deepEqual(read.errors.map(({ unit }) => unit), ["b.service"]);
});
