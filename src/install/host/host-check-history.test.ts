// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a temporary directory holds the history, and no program is started
/** HEY-37: what is kept of `host:check` after an update: the reading of its answer, the history file, and the step the update runs. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { appendHistory, hostCheckHistoryPath, parseHistory, readingOf, recordHostCheck, TRIM_ABOVE_LINES, TRIM_TO_LINES } from "./host-check-history.ts";
import type { HistoryEntry } from "./host-check-history.types.ts";

const report = (value: unknown, status: number | null = 0) => ({ status, stdout: `${JSON.stringify(value)}\n`, stderr: "" });
const NOT_ENABLED = { unit: "a11ign-work-tick.timer", problem: "NOT ENABLED", detail: "long prose", manualFix: true };
const entry = (at: number, over: Partial<HistoryEntry> = {}): HistoryEntry => ({ at, from: "v0.1.0", to: "v0.2.0", reading: { ok: true, findings: [] }, ...over });
const historyIn = (prefix: string) => join(temporaryDirectory(prefix), "home", "host-check-history.jsonl");
const kept = (path: string) => parseHistory(readFileSync(path, "utf8"));

test("a reading keeps every finding's unit and problem, and nothing else of it, whatever the exit status", () => {
  for (const status of [0, 1]) {
    assert.deepEqual(readingOf(report({ asked: true, findings: [NOT_ENABLED], notes: [] }, status)), { ok: true, findings: [{ unit: NOT_ENABLED.unit, problem: "NOT ENABLED" }] });
  }
});

test("a host:check that gives no reading is a failed reading that says why, never an empty one", () => {
  assert.deepEqual(readingOf({ status: 1, stdout: "host units: 3 problem(s).\n", stderr: "\nError: no project\n    at x\n" }), { ok: false, why: "host:check exited 1 without a report: Error: no project" });
  const uncaught = "file:///tool/current/src/host-units.ts:12\n    throw new Error(why);\n          ^\n\nError: no project\n    at x\n";
  assert.deepEqual(readingOf({ status: 1, stdout: "", stderr: uncaught }), { ok: false, why: "host:check exited 1 without a report: file:///tool/current/src/host-units.ts:12: Error: no project" });
  assert.deepEqual(readingOf({ status: 0, stdout: "", stderr: "" }), { ok: false, why: "host:check exited 0 without a report" });
  assert.deepEqual(readingOf({ status: null, stdout: "", stderr: "spawnSync node ENOENT" }), { ok: false, why: "host:check did not run to an end: spawnSync node ENOENT" });
  assert.deepEqual(readingOf(report({ asked: false, findings: [], notes: [] })), { ok: false, why: "not asked: no systemd user manager" });
  for (const value of [null, { findings: [] }, { asked: true }, { asked: true, findings: [{ unit: "a.timer" }] }]) assert.equal(readingOf(report(value)).ok, false, JSON.stringify(value));
});

test("the history file is in agent-org's home, beside the status file", () => {
  assert.equal(hostCheckHistoryPath({ ATOMAUT_HOME: "/h/.agent-org" }, "/h"), "/h/.agent-org/host-check-history.jsonl");
});

test("entries are appended one line each, in a directory that is made when it is missing, and read back", () => {
  const path = historyIn("history-append-");
  appendHistory(path, entry(1));
  appendHistory(path, entry(2, { reading: { ok: false, why: "no" } }));
  assert.deepEqual(kept(path), [entry(1), entry(2, { reading: { ok: false, why: "no" } })]);
});

test("a line cut short is skipped, and does not swallow the entry written after it", () => {
  const path = historyIn("history-torn-");
  appendHistory(path, entry(1));
  writeFileSync(path, `${readFileSync(path, "utf8")}{"at":2,"fr`);
  appendHistory(path, entry(3));
  assert.deepEqual(kept(path).map(({ at }) => at), [1, 3]);
});

test("a line that is no entry is skipped", () => {
  const no = [{}, { at: 1, from: null, to: "v1" }, { at: 1, from: 2, to: "v1", reading: { ok: false, why: "x" } }, { at: 1, from: null, to: "v1", reading: { ok: true, findings: [{}] } }];
  const text = no.map((each) => JSON.stringify(each)).join("\n");
  assert.deepEqual(parseHistory(text), []);
  const first = entry(1, { from: null });
  assert.deepEqual(parseHistory(`not json\n${JSON.stringify(first)}\n`), [first]);
});

test("a file past the limit is cut to its newest lines, and one at the limit is left whole", () => {
  const path = historyIn("history-trim-");
  appendHistory(path, entry(0));
  writeFileSync(path, Array.from({ length: TRIM_ABOVE_LINES - 1 }, (_, at) => `${JSON.stringify(entry(at))}\n`).join(""));
  appendHistory(path, entry(TRIM_ABOVE_LINES - 1));
  assert.equal(kept(path).length, TRIM_ABOVE_LINES);
  appendHistory(path, entry(TRIM_ABOVE_LINES));
  assert.deepEqual([kept(path).length, kept(path)[0]?.at, kept(path).at(-1)?.at], [TRIM_TO_LINES, TRIM_ABOVE_LINES + 1 - TRIM_TO_LINES, TRIM_ABOVE_LINES]);
});

test("a release with no host:check to run is kept as a failed reading", () => {
  const path = historyIn("history-nothing-");
  const tool = join(temporaryDirectory("history-no-tool-"), "tool");
  const ran: unknown[] = [];
  const said = recordHostCheck({ tool, path, move: { from: null, to: "v0.2.0" } }, { run: (_node, arguments_) => {
    ran.push(arguments_);
    return { status: 1, stdout: "", stderr: "Error: Cannot find module (from the stand-in)\n" };
  } });
  assert.deepEqual(ran, [[join(tool, "current", "src", "bin.ts"), "host:check", "--json"]]);
  assert.equal(kept(path)[0]?.reading.ok, false);
  assert.match(said.said.join("\n"), /kept a failed reading \(host:check exited 1 without a report: Error: Cannot find module \(from the stand-in\)/);
});

test("a history that cannot be written is one failed line, and nothing is thrown", () => {
  const path = temporaryDirectory("history-unwritable-");
  const said = recordHostCheck({ tool: "/nowhere", path, move: { from: "v0.1.0", to: "v0.2.0" } }, { run: () => ({ status: 0, stdout: "", stderr: "" }) });
  assert.deepEqual(said.said, []);
  assert.equal(said.failed.length, 1);
  assert.match(said.failed[0] ?? "", /the reading for v0\.2\.0 was not kept at .*EISDIR/);
});

test("HEY-150: a report that says why it was not asked keeps that reason, and one that does not keeps the systemd one", () => {
  const why = "this is a ticket-only host: x";
  assert.deepEqual(readingOf(report({ asked: false, why, findings: [], notes: [] })), { ok: false, why: `not asked: ${why}` });
  assert.deepEqual(readingOf(report({ asked: false, why: 7, findings: [], notes: [] })), { ok: false, why: "not asked: no systemd user manager" });
});
