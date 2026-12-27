/** The spans the gate writes about its own steps, when a caller names a file for them. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { GATE_SPANS_ENV, endGateSpan, largestSpans, readGateSpans } from "../lib/test-runs/spawn-census.ts";
import { workGateSource } from "../lib/source-reading/work-gate-source.ts";
import { withTemporaryDirectory } from "./spawned-child-fixture.ts";
import type { OrdersValue } from "./gate-spans.types.ts";

const span = (name: string, wallMs: number, cpuMs: number | null = 0) => ({ name, wallMs, cpuMs, ghCalls: null });

test("#1050 POSITIVE: the five largest spans come out largest wall first, CPU breaking a tie and the gate's order the next", () => {
  const spans = [span("a", 10), span("b", 500), span("c", 70, 5), span("d", 70, 9), span("e", 3), span("f", 200), span("g", 70, 9), span("h", 40)];
  assert.deepEqual(largestSpans(spans).map(({ name }) => name), ["b", "f", "d", "g", "c"]);
  assert.deepEqual(largestSpans([span("only", 4)]).map(({ name }) => name), ["only"], "fewer than five are all kept");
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

test("#1050: the real gate ends a span at the reads the row names, and `main` still hands the tick no span of its own", () => {
  const source = workGateSource();
  for (const name of ["startup", "readPrs", "readReadyRows", "followUps", "decide", "orgHealth", "performActions", "settleOrders"]) {
    assert.match(source, new RegExp(String.raw`endGateSpan\("${name}"[,)]`), `the gate ends a span named ${name}`);
  }
  assert.ok(!/stdout\.write\([^)]*endGateSpan/.test(source), "a span is never part of what the gate prints");
});
