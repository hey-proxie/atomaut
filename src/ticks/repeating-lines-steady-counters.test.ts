// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no gh and no journalctl here: the shipped allowlist is read from disk, the gate-rest line is the tick's own formatter, and the read memo line is from the gate's own writer over a `gh` answered in this process
/**
 * The lines come from their writers' own code, so a change to either wording fails here rather than silently stopping the match.
 */
import { test } from "node:test";
import { testEach } from "../lib/test-each.ts";
import { budgetOf } from "../gh/gh-conditional.ts";
import { loadAllowlist, normaliseLine, parseTicks, repeatingLines } from "./repeating-lines.ts";
import { tickReadingLines } from "../work-gate/tick/tick-decisions-and-flags.ts";
import { answeringProgramsSync } from "../lib/stand-ins/stand-in-programs.test.support.ts";
import { readMemoLineOf } from "../work-gate/reads.ts";
import { defaultRun, holdReadMemo, readMemoReading, releaseReadMemo } from "../work-gate/reads/read-memo-and-exit.ts";
import assert from "node:assert/strict";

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

/** The gate's `gate-rest:` line, from the tick's own formatter, with the counts the digest measured. */
const GATE_REST = tickReadingLines(budgetOf(), { asked: 21, notModified: 15 }).find((line) => line.startsWith("gate-rest: "));

/** The gate's `read memo:` line, from its own writer, over the memo's own count of one read asked twice. */
function readMemoLine(): string {
  const LIST = ["pr", "list", "--state", "merged", "--limit", "100"];
  return answeringProgramsSync(({ file }) => (file === "gh" ? { stdout: "answer\n" } : undefined), () => {
    holdReadMemo();
    defaultRun(LIST);
    defaultRun(LIST);
    const line = readMemoLineOf(readMemoReading());
    releaseReadMemo();
    return line;
  });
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
    lineCheck: (line: string | undefined = "") => {
      assert.match(line, /^read memo: 1 identical read\(s\) answered from memory, 1 distinct answer\(s\) held at the end of the tick\.$/, "the gate's own line");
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
