// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here may reach the network, a real `gh` or a session.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GATE, GATE_BUDGET_MS, WAKE_ROOM_MS, gateBudgetLine, wholeOrderLines } from "../../work-tick-program.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { tickHere } from "../../work-tick-cost/tick-in-process.test.support.ts";

const SRC = fileURLToPath(new URL("../..", import.meta.url));
/**
 * The unit's TimeoutStartSec is the wall clock the gate budget must leave room under: one slow read otherwise spent the whole timeout and the tick was killed with no line saying which read it was in.
 */
const UNIT = join(SRC, "..", "host", "work-tick.service.in");

test("#1080 (a): the gate's budget leaves the unit's TimeoutStartSec room for the wake step", () => {
  const line = readFileSync(UNIT, "utf8").split("\n").find((text) => text.startsWith("TimeoutStartSec=")) ?? "";
  const unitMs = Number(line.slice("TimeoutStartSec=".length)) * 1000;
  assert.ok(unitMs > 0, `the unit declares a start timeout: ${line}`);
  assert.ok(GATE_BUDGET_MS > 0);
  assert.ok(GATE_BUDGET_MS * 2 <= unitMs, "the gate's budget is well under the unit's timeout");
  assert.ok(GATE_BUDGET_MS + WAKE_ROOM_MS <= unitMs, "the budget and the room for wake fit inside the unit's timeout");
});

test("#1080 (positive control): an in-budget gate reaches wake unchanged, and no budget line is written", () => {
  const order = JSON.stringify({ order: "a" });
  const ran = tickHere(temporaryDirectory("tick-budget-"), { gate: () => ({ status: GATE.WORK, stdout: `${order}\n` }), wake: (input) => ({ stdout: `GOT:${JSON.stringify(input)}\n` }) });
  assert.equal(ran.delivered.length, 1, ran.stderr);
  assert.ok(ran.stdout.includes(`GOT:${JSON.stringify(`${order}\n`)}`), `wake received the gate's output as printed: ${ran.stdout}`);
  assert.doesNotMatch(ran.stderr, /GATE OUT OF BUDGET/, "a gate inside its budget is not named as out of it");
});

test("#1080: wholeOrderLines keeps the JSON lines and drops the segment after the last newline and any line that is not JSON", () => {
  assert.deepEqual(wholeOrderLines(""), []);
  assert.deepEqual(wholeOrderLines('{"a":1}\n'), ['{"a":1}']);
  assert.deepEqual(wholeOrderLines('{"a":1}\n{"b":2'), ['{"a":1}'], "the line the kill cut is not an order");
  assert.deepEqual(wholeOrderLines('{"a":1}\n{"b":2}'), ['{"a":1}'], "a complete JSON object with no newline after it is still the line the kill cut");
  assert.deepEqual(wholeOrderLines('{"a":1}\nnot json\n{"b":2}\n{"c'), ['{"a":1}', '{"b":2}']);
});

function assertBudgetLinesFromCensus(directory: string) {
  const census = join(directory, "tick-census.1.jsonl");
  assert.equal(gateBudgetLine(census, 0), `GATE OUT OF BUDGET after ${GATE_BUDGET_MS / 1000} s: no census file. no whole order printed, so CANNOT ASK and nothing was woken.`);
  writeFileSync(census, [
    { cmd: "git", line: "git rev-list --count HEAD", ms: 4, pid: 2 },
    { cmd: "gh", line: "gh pr list", ms: null, pid: 3 },
    { cmd: "git", line: "git rev-parse HEAD", ms: 2, pid: 4, phase: "snapshot" },
  ].map((record) => `${JSON.stringify(record)}\n`).join(""));
  assert.equal(gateBudgetLine(census, 2), `GATE OUT OF BUDGET after ${GATE_BUDGET_MS / 1000} s: in gh pr list, 1 reads finished. 2 whole order(s) handed on to wake.`,
    "the phase-tagged read is the tick's own and is not counted as a gate read");
  writeFileSync(census, `${JSON.stringify({ cmd: "git", line: "git rev-list", ms: 4, pid: 2 })}\n`);
  assert.match(gateBudgetLine(census, 0), /: no unfinished read on record \(a synchronous read killed mid-call writes none\), 1 reads finished\./);
}

test("#1080: gateBudgetLine says what it can see, and says so when it can see nothing", () => {
  assertBudgetLinesFromCensus(temporaryDirectory("budget-line-"));
});
