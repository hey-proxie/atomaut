// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a temporary directory holds the history, and the one program run is a script this file writes there
/** HEY-37: what is kept of `host:check` after an update: the reading of its answer, the history file, and the step the update runs. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { appendHistory, hostCheckHistoryPath, parseHistory, readingOf, recordHostCheck, TRIM_ABOVE_LINES, TRIM_TO_LINES } from "./host-check-history.ts";
import type { HistoryEntry } from "./host-check-history.types.ts";

const report = (value: unknown, status: number | null = 0) => ({ status, stdout: `${JSON.stringify(value)}\n`, stderr: "" });
const NOT_ENABLED = { unit: "a11ign-work-tick.timer", problem: "NOT ENABLED", detail: "long prose", manualFix: true };
const entry = (at: number, over: Partial<HistoryEntry> = {}): HistoryEntry => ({ at, from: "v0.1.0", to: "v0.2.0", reading: { ok: true, findings: [] }, ...over });
const historyIn = (prefix: string) => join(tmpDir(prefix), "home", "host-check-history.jsonl");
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

/** A tool, in a directory named from `prefix`, whose `current` release has a `host:check` that reports the arguments and host file it was given, as findings. */
function toolThatReports(prefix: string): string {
  const tool = join(tmpDir(prefix), "tool");
  mkdirSync(join(tool, "current", "src"), { recursive: true });
  writeFileSync(join(tool, "current", "src", "bin.ts"), "process.stdout.write(JSON.stringify({ asked: true, findings: [{ unit: process.argv.slice(2).join(' '), problem: String(process.env.ATOMAUT_HOST) }], notes: [] }));\n");
  return tool;
}

test("the step runs `host:check --json` of the release `current` names as a program, with the host file, and keeps what it said", () => {
  const tool = toolThatReports("history-step-");
  const path = historyIn("history-step-file-");
  const said = recordHostCheck({ tool, path, move: { from: "v0.1.0", to: "v0.2.0" } }, { now: () => 7, env: { ATOMAUT_HOST: "/h/host.json" } });
  assert.deepEqual(kept(path), [{ at: 7, from: "v0.1.0", to: "v0.2.0", reading: { ok: true, findings: [{ unit: "host:check --json", problem: "/h/host.json" }] } }]);
  assert.deepEqual(said, { said: [`host check history: kept 1 finding for v0.2.0 in ${path}`], failed: [] });
});

test("a release with no host:check to run is kept as a failed reading", () => {
  const path = historyIn("history-nothing-");
  const said = recordHostCheck({ tool: join(tmpDir("history-no-tool-"), "tool"), path, move: { from: null, to: "v0.2.0" } });
  assert.equal(kept(path)[0]?.reading.ok, false);
  assert.match(said.said.join("\n"), /kept a failed reading \(host:check exited 1 without a report: /);
});

test("a history that cannot be written is one failed line, and nothing is thrown", () => {
  const path = tmpDir("history-unwritable-");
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
