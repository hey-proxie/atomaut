// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no gh and no journalctl here: the shipped allowlist is read from disk, the gate-rest line is the tick's own formatter, and the read memo line is written by a child process whose `gh` is a stub on PATH.
/**
 * The lines come from their writers' own code, so a change to either wording fails here rather than silently stopping the match.
 */
import { test } from "node:test";
import { testEach } from "../lib/test-each.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { budgetOf } from "../gh/gh-conditional.ts";
import { loadAllowlist, normaliseLine, parseTicks, repeatingLines } from "./repeating-lines.ts";
import { tickReadingLines } from "../work-gate/tick/tick-decisions-and-flags.ts";

const TICKS = 40;
const TICK_MINUTES = 2;
const pad = (n: number) => String(n).padStart(2, "0");
const at = (i: number) => `2026-10-12T${pad(Math.floor((i * TICK_MINUTES) / 60))}:${pad((i * TICK_MINUTES) % 60)}:00+00:00`;
const row = (i: number, unit: string, message: string) => `${at(i)} agents ${unit}[1]: ${message}`;

/** `TICKS` complete ticks each printing `line`, as `journalctl -o short-iso` would. */
function ticksOf(line: string) {
  return parseTicks(Array.from({ length: TICKS }, (_, tickIndex) => [
    row(tickIndex, "systemd", "Starting a11ign-work-tick.service - a11ign: ask work-gate whether there is work..."),
    row(tickIndex, "node", line),
    row(tickIndex, "systemd", "Finished a11ign-work-tick.service - a11ign: ask work-gate whether there is work."),
  ].join("\n")).join("\n"));
}

const shipped = () => loadAllowlist();
const entryFor = (line: string) => shipped().find((a) => a.pattern.test(normaliseLine(line)));

const WORK_GATE = fileURLToPath(new URL("../work-gate.ts", import.meta.url));
/** The module that defines `defaultRun` and writes the `read memo:` line at exit. */
const READS = fileURLToPath(new URL("../work-gate/reads/read-memo-and-exit.ts", import.meta.url));
/** The reads module whose import holds the memo for the gate. */
const READS_MODULE = fileURLToPath(new URL("../work-gate/reads.ts", import.meta.url));

/** The gate's `gate-rest:` line, from the tick's own formatter, with the counts the digest measured. */
const GATE_REST = tickReadingLines(budgetOf(), { asked: 21, notModified: 15 }).find((line) => line.startsWith("gate-rest: "));

const READ_MEMO_CHILD = `const [entry, readsPath, exitPath] = process.argv.slice(1);
      process.argv[1] = entry;
      await import("file://" + readsPath);
      const reads = await import("file://" + exitPath);
      const LIST = ["pr", "list", "--state", "merged", "--limit", "100"];
      reads.defaultRun(LIST);
      reads.defaultRun(LIST);`;

/**
 * The gate's `read memo:` line, as its process writes it at exit. The child imports the reads with `argv[1]` set to work-gate.ts, which is what makes
 * it the gate, asks one read twice through a stub `gh` on PATH, and the line is what it says on stderr.
 */
function readMemoLine(): string | undefined {
  const directory = mkdtempSync(join(tmpdir(), "steady-counters-"));
  try {
    return readMemoLineIn(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function readMemoLineIn(directory: string): string | undefined {
  writeFileSync(join(directory, "gh"), "#!/bin/sh\necho answer\n");
  chmodSync(join(directory, "gh"), 0o755);
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", READ_MEMO_CHILD, WORK_GATE, READS_MODULE, READS], {
    encoding: "utf8", env: { ...process.env, PATH: `${directory}:${process.env.PATH}` },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stderr.split("\n").find((line) => line.startsWith("read memo: "));
}

testEach("the shipped allowlist allows a counter line, with a reason that names its writer", [
  {
    name: "the gate-rest line is the tick's own line, and the shipped allowlist allows it with a reason that names its writer",
    line: () => GATE_REST,
    lineCheck: (line: string | undefined) => {
      assert.equal(line, "gate-rest: 15 of 21 conditional reads answered 304", "the formatter's own line");
    },
    writer: /src\/work-gate\/tick\/tick-decisions-and-flags\.ts/,
  },
  {
    name: "the read memo line is the gate's own line, and the shipped allowlist allows it with a reason that names its writer",
    line: () => readMemoLine(),
    lineCheck: (line: string | undefined) => {
      assert.match(line ?? "", /^read memo: 1 identical read\(s\) answered from memory, 1 distinct answer\(s\) held at the end of the tick\.$/, "the gate's own line");
    },
    writer: /src\/work-gate\/reads\/read-memo-and-exit\.ts/,
  },
], (scenario) => {
  const line = scenario.line();
  scenario.lineCheck(line);
  const entry = entryFor(line ?? "");
  assert.ok(entry, "an entry matches the line");
  assert.notEqual(entry.reason.trim(), "", "the entry carries its reason");
  assert.match(entry.reason, scenario.writer, "the reason names the file that writes it");
});

test("40 ticks of each counter are offered with an empty allowlist and not with the shipped one", () => {
  const READ_MEMO = readMemoLine() ?? "";
  for (const line of [GATE_REST ?? "", READ_MEMO]) {
    assert.equal(repeatingLines({ ticks: ticksOf(line), allow: [] }).length, 1, `control: offered without the entry: ${line}`);
    assert.deepEqual(repeatingLines({ ticks: ticksOf(line), allow: shipped() }), [], `not offered with the entry: ${line}`);
  }
});

test("the same family's other tails are NOT allowed by the shipped allowlist, and 40 ticks of each are still offered", () => {
  const controls = [
    "gate-rest: 15 of 21 conditional reads refused",
    "read memo: 11 read(s) refused",
  ];
  for (const line of controls) {
    assert.equal(entryFor(line), undefined, `not allowlisted: ${line}`);
    assert.equal(repeatingLines({ ticks: ticksOf(line), allow: shipped() }).length, 1, `still offered: ${line}`);
  }
});
