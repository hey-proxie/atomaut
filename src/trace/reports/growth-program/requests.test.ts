/** Every request of a transcript with its growth. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { lines, message, order, results, stamp, step } from "../growth.test.support.ts";
import type { Marker } from "../growth.types.ts";
import { byId,prompt, WORKER } from "../growth-shared.test.support.ts";
import { MIXED, NOT_DERIVABLE, PROMPT, START_OF_WINDOW } from "./labels.ts";
import { requestsOf } from "./requests.ts";

const compaction = (n: number) => ({ type: "user", timestamp: stamp(n), isCompactSummary: true, message: { role: "user", content: "summary of the work so far" } });

const cleared = (n: number) => ({ type: "user", timestamp: stamp(n), isMeta: true, message: { role: "user", content: "<command-name>/clear</command-name>" } });

const boundary = (n: number) => ({ type: "system", subtype: "compact_boundary", timestamp: stamp(n) });

/**
 * The window after a break is differenced against its own first request, not the one before it. The request right after the break is not 0 growth: 0 - 5200 would be -5200, and a 0 would read as a request that grew nothing.
 * @param name the test's label, printed with each failure
 * @param marker the record that breaks the window: a compaction, a clear or a boundary
 * @param why the not-derivable reason the request right after the break must carry
 */
function assertNoGrowthAcross(name: string, marker: object, why: unknown) {
  const text = lines([order(0), ...step(1, { id: "a", read: 5000, tools: ["Read"] }), ...step(2, { id: "b", read: 5200, tools: ["Bash"] }), marker, ...step(4, { id: "c", read: 0, tools: ["Bash"] }), ...step(5, { id: "d", read: 900 })]);
  const requestsById = byId(requestsOf(text, "worker-9"));
  assert.equal(requestsById.a.growth, null, name);
  assert.equal(requestsById.a.reason, NOT_DERIVABLE.FIRST, name);
  assert.equal(requestsById.c.growth, null, name);
  assert.equal(requestsById.c.reason, why, name);
  assert.equal(requestsById.d.growth, 900, name);
  assert.equal(requestsById.d.tool, START_OF_WINDOW, name);
}

const side = (marker: Marker) => ({ ...(marker as Exclude<Marker, string>), isSidechain: true });

const run = (marker: Marker) => {
  const text = lines([
    order(0),
    ...step(1, { id: "m0", read: 0, tools: ["Agent"] }),
    ...step(1.2, { id: "s0", read: 100, tools: ["Read"], sidechain: true }),
    marker,
    ...step(1.6, { id: "s1", read: 110, tools: ["Read"], sidechain: true }),
    ...step(2, { id: "m1", read: 100, tools: ["Bash"] }),
    ...step(3, { id: "m2", read: 150 }),
  ]);
  return byId(requestsOf(text, "worker-9"));
};

const assertResetsOnlyItsThread = (name: string, marker: Parameters<typeof run>[0], why: unknown) => {
  const own = run(side(marker));
  assert.deepEqual([own.s1.growth, own.s1.reason], [null, why], name);
  assert.deepEqual([own.m1.growth, own.m2.growth], [100, 50], name);
  const parents = run(marker);
  assert.deepEqual([parents.s1.growth, parents.s1.reason], [10, null], name);
  assert.deepEqual([parents.m1.growth, parents.m1.reason], [null, why], name);
};

/** The compaction, boundary and clear markers, each written one second in, and why a request after each has no growth. */
const RESET_MARKERS_AT_3: [string, object, unknown][] = [["summary", compaction(3), NOT_DERIVABLE.AFTER_COMPACTION], ["boundary", boundary(3), NOT_DERIVABLE.AFTER_COMPACTION], ["clear", cleared(3), NOT_DERIVABLE.AFTER_CLEAR]];

test("a request's growth is the difference of consecutive cache reads, attributed to the tool before the request that wrote it", () => {
  const requestsById = byId(requestsOf(WORKER, "worker-9"));
  assert.deepEqual([requestsById.m1.growth, requestsById.m2.growth, requestsById.m3.growth, requestsById.m4.growth], [100, 50, 250, 10]);
  assert.deepEqual([requestsById.m1.tool, requestsById.m2.tool, requestsById.m3.tool, requestsById.m4.tool], [START_OF_WINDOW, "Read", "Bash", "Grep"]);
  assert.notEqual(requestsById.m3.tool, "Grep");
  assert.notEqual(requestsById.m2.tool, "Bash");
});

test("parallel calls of two different tools are `mixed` with the names kept, and the same tool twice is that tool", () => {
  const requestsById = byId(requestsOf(WORKER, "worker-9"));
  const longer = lines([order(0), ...step(1, { id: "x0", read: 0, tools: ["Read", "Bash"] }), ...step(2, { id: "x1", read: 10, tools: ["Bash"] }), ...step(3, { id: "x2", read: 20, tools: ["Bash", "Bash"] }), ...step(4, { id: "x3", read: 60 }), ...step(5, { id: "x4", read: 70 })]);
  const longerById = byId(requestsOf(longer, "worker-9"));
  assert.equal(longerById.x2.tool, MIXED);
  assert.deepEqual(longerById.x2.calls, ["Bash", "Read"]);
  assert.equal(longerById.x3.tool, "Bash");
  assert.equal(longerById.x4.tool, "Bash");
  assert.equal(requestsById.m4.tool, "Grep");
});

test("an order or a prompt between two requests is the cause, not the tool before it", () => {
  const interrupted = lines([order(0), ...step(1, { id: "p0", read: 0, tools: ["Read"] }), prompt(2), ...message(3, { id: "p1", read: 100, tools: ["Bash"] }), results(3.5), ...step(4, { id: "p2", read: 130 }), ...step(5, { id: "p3", read: 140 })]);
  const requestsById = byId(requestsOf(interrupted, "worker-9"));
  assert.equal(requestsById.p1.tool, START_OF_WINDOW);
  assert.equal(requestsById.p2.tool, PROMPT);
  assert.equal(requestsById.p3.tool, "Bash");
});

test("the first request of a session and the first after a compaction or a clear have no growth: not derivable, never 0", () => {
  for (const [name, marker, why] of RESET_MARKERS_AT_3) assertNoGrowthAcross(String(name), marker, why);
  const flatRecords = lines([order(0), ...step(1, { id: "a", read: 100, tools: ["Read"] }), ...step(2, { id: "b", read: 100, tools: ["Bash"] })]);
  const flat = byId(requestsOf(flatRecords, "worker-9"));
  assert.equal(flat.b.growth, 0);
  assert.equal(flat.b.reason, null);
});

test("a fall in cache read is not growth, and the request after it holds a rewrite of the window, not a tool result", () => {
  const expired = lines([order(0), ...step(1, { id: "a", read: 900, tools: ["Read"] }), ...step(2, { id: "b", read: 1000, tools: ["Bash"] }), ...step(3, { id: "c", read: 0, tools: ["Bash"] }), ...step(4, { id: "d", read: 1200, tools: ["Read"] }), ...step(5, { id: "e", read: 1300 })]);
  const requestsById = byId(requestsOf(expired, "worker-9"));
  assert.equal(requestsById.b.growth, 100);
  assert.deepEqual([requestsById.c.growth, requestsById.c.reason], [null, NOT_DERIVABLE.SHRANK]);
  assert.deepEqual([requestsById.d.growth, requestsById.d.reason], [null, NOT_DERIVABLE.REWRITTEN]);
  assert.equal(requestsById.e.growth, 100);
});

test("a marker resets the window of the thread it is written in: a subagent's own compaction or clear is not derivable, and neither thread's is the other's", () => {
  for (const [name, marker, why] of [["summary", compaction(1.4), NOT_DERIVABLE.AFTER_COMPACTION], ["boundary", boundary(1.4), NOT_DERIVABLE.AFTER_COMPACTION], ["clear", cleared(1.4), NOT_DERIVABLE.AFTER_CLEAR]]) assertResetsOnlyItsThread(name as string, marker as Parameters<typeof run>[0], why);
});
