// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * What a tick does with the spans its gate wrote, in this process. The real `endGateSpan` in a real gate process is `gate-spans.e2e.test.ts`'s.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GATE_SPANS_ENV, endGateSpan, largestSpans, readGateSpans } from "../lib/test-runs/spawn-census.ts";
import { workGateSource } from "../lib/source-reading/work-gate-source.ts";
import { EXIT, gateSpansOf } from "../work-tick-program.ts";
import { withTemporaryDirectory } from "./tick-run-fixture.ts";
import { tickHere } from "./tick-in-process.test.support.ts";
import type { TickAnswers } from "./tick-in-process.types.ts";
import type { NamedSpan, OrdersValue, TickPreparer, TimedSpan } from "./gate-spans.types.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";

const span = (name: string, wallMs: number, cpuMs: number | null = 0) => ({ name, wallMs, cpuMs, ghCalls: null });

/**
 * A gate that left these lines in the file the tick named for its spans.
 * @param lines the lines, as written
 */
const writing = (lines: string[]) => (path: string) => {
  appendFileSync(path, `${lines.join("\n")}\n`);
  return {};
};
/**
 * A gate that reported these spans.
 * @param steps the spans, as [name, ms] pairs in the order they ended
 */
const reporting = (steps: [string, number][]) => writing(steps.map(([name, ms]) => JSON.stringify(span(name, ms))));

function runTick(answers: TickAnswers = {}, prepare: TickPreparer = () => undefined) {
  return withTemporaryDirectory("gate-spans-tick-", (directory) => {
    prepare(directory);
    const { status, stdout, stderr, lines, delivered } = tickHere(directory, answers);
    return { ran: { status, stdout, stderr }, lines, delivered };
  });
}

test("#1050 POSITIVE: the five largest spans come out largest wall first, CPU breaking a tie and the gate's order the next", () => {
  const spans = [span("a", 10), span("b", 500), span("c", 70, 5), span("d", 70, 9), span("e", 3), span("f", 200), span("g", 70, 9), span("h", 40)];
  assert.deepEqual(largestSpans(spans).map(({ name }) => name), ["b", "f", "d", "g", "c"]);
  assert.deepEqual(largestSpans([span("only", 4)]).map(({ name }) => name), ["only"], "fewer than five are all kept");
});

test("#1050: a tick whose gate ended spans carries `gateSpans`: at most five, largest first, each with name, wallMs and cpuMs", () => {
  const steps: [string, number][] = [["tiny", 200], ["slow", 250], ["mid", 120], ["small", 30], ["smaller", 10], ["quick", 1], ["last", 60]];
  const { ran, lines } = runTick({ gate: reporting(steps) });
  assert.equal(ran.status, EXIT.QUIET, ran.stderr);
  const { gateSpans } = lines[0];
  assert.equal(gateSpans.length, 5);
  const names = gateSpans.map((entry: NamedSpan) => entry.name);
  assert.ok(["slow", "mid", "last"].every((name) => names.includes(name)), `the three longest waits are kept: ${names}`);
  assert.ok(!names.includes("quick") && !names.includes("smaller"), `the two shortest are dropped (the first span, from process start, is the gate's startup too): ${names}`);
  for (const entry of gateSpans) assert.deepEqual(Object.keys(entry).toSorted(compareCodeUnits), ["cpuMs", "ghCalls", "name", "wallMs"]);
  assert.ok(gateSpans.every((entry: TimedSpan, at: number) => at === 0 || gateSpans[at - 1].wallMs >= entry.wallMs), "largest wall first");
  assert.ok(gateSpans[0].wallMs >= 250 && typeof gateSpans[0].cpuMs === "number", JSON.stringify(gateSpans[0]));
});

test("#1050 NEGATIVE CONTROL: a gate that reported no span carries `gateSpans: null`, never `[]`, and the tick is otherwise unchanged", () => {
  const { ran, lines } = runTick();
  assert.equal(ran.status, EXIT.QUIET, ran.stderr);
  assert.ok("gateSpans" in lines[0], "the key is on every line");
  assert.equal(lines[0].gateSpans, null);
});

test("#1050: output the tick does not recognise as spans is ignored -- the file's other lines never become a span and never fail the tick", () => {
  const junk = ["not json", "null", '"text"', '{"name":7,"wallMs":1}', '{"name":"x"}', '{"name":"y","wallMs":"3"}', ""];
  const junkOnly = runTick({ gate: writing(junk) });
  assert.equal(junkOnly.ran.status, EXIT.QUIET, junkOnly.ran.stderr);
  assert.equal(junkOnly.lines[0].gateSpans, null, "a file of nothing but junk is a gate that did not report");
  const realSpan = JSON.stringify(span("real", 20));
  const mixed = runTick({ gate: writing([...junk, realSpan]) });
  assert.deepEqual(mixed.lines[0].gateSpans.map((entry: NamedSpan) => entry.name), ["real"]);
});

test("#1050: the gate's orders reach `wake` byte-identical with and without the reporting", () => {
  const order = `${JSON.stringify({ to: "ceo", text: "an order", n: 1 })}\n`;
  const printing = { status: 1, stdout: order };
  const without = runTick({ gate: () => printing });
  const withSpans = runTick({ gate: (path) => ({ ...reporting([["a", 5], ["b", 5]])(path), ...printing }) });
  assert.equal(without.ran.status, withSpans.ran.status);
  assert.equal(withSpans.ran.stdout, without.ran.stdout);
  assert.deepEqual(withSpans.delivered, [order]);
  assert.deepEqual(without.delivered, [order]);
  assert.equal(withSpans.ran.stderr.replaceAll(/\d+ ms/g, "N ms"), without.ran.stderr.replaceAll(/\d+ ms/g, "N ms"), "nothing is added to the gate's stderr either");
});

test("#1050: spans a killed tick of the same pid left are removed before the gate runs, so they are not read as this tick's", () => {
  const { lines } = runTick({}, (directory) => writeFileSync(join(directory, `tick-gate-spans.${process.pid}.jsonl`), `${JSON.stringify(span("stale", 9000))}\n`));
  assert.equal(lines[0].gateSpans, null);
});

test("#1050: a span is written only when the tick names a file, writes nothing to stdout, and hands back what it was given", () => {
  const before = unsetVariable(GATE_SPANS_ENV);
  try {
    assertSpanWrittenOnlyWhenNamed();
  } finally {
    restoreVariable(GATE_SPANS_ENV, before);
  }
});

function unsetVariable(name: string): string | undefined {
  const before = process.env[name];
  delete process.env[name];
  return before;
}

function restoreVariable(name: string, before: string | undefined): void {
  if (before === undefined) delete process.env[name];
  else process.env[name] = before;
}

function assertSpanWrittenOnlyWhenNamed(): void {
  const value = { orders: [1, 2] };
  assert.equal(endGateSpan("anything", value), value, "no file named: the value, and no side effect");
  withTemporaryDirectory("gate-spans-", (directory) => assertSpanWrittenToFile(directory, value));
}

function assertSpanWrittenToFile(directory: string, value: OrdersValue): void {
  const file = join(directory, "spans.jsonl");
  process.env[GATE_SPANS_ENV] = file;
  assert.equal(endGateSpan("named", value), value);
  assert.equal(readGateSpans(file)?.[0].name, "named");
  assert.equal(readGateSpans(join(directory, "missing.jsonl")), null, "a file that is not there is `null`, which is not a free gate");
}

test("#1050: a gate killed at its budget adds the span it was in, named for the last step that ended, and a gate that reported nothing is still `null`", () => {
  const ended = [span("readPrs", 3000), span("followUps", 20000)];
  const [first, ...rest] = gateSpansOf(ended, 300_100) ?? [];
  assert.equal(first.name, "unfinished after followUps");
  assert.equal(first.wallMs, 300_100 - 23_000);
  assert.deepEqual([first.cpuMs, first.ghCalls], [null, null], "unread, not zero");
  assert.deepEqual(rest.map(({ name }) => name), ["followUps", "readPrs"]);
  assert.deepEqual(gateSpansOf(ended)?.map(({ name }) => name), ["followUps", "readPrs"], "a gate that finished has no unfinished span");
  assert.equal(gateSpansOf(null, 300_100), null);
});

test("#1050: the real gate ends a span at the reads the row names, and `main` still hands the tick no span of its own", () => {
  const source = workGateSource();
  for (const name of ["startup", "readPrs", "readReadyRows", "followUps", "decide", "orgHealth", "performActions", "settleOrders"]) {
    assert.match(source, new RegExp(String.raw`endGateSpan\("${name}"[,)]`), `the gate ends a span named ${name}`);
  }
  assert.ok(!/stdout\.write\([^)]*endGateSpan/.test(source), "a span is never part of what the gate prints");
});
