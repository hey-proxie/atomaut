// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * An ordinary tick and a slow one, in this process. A tick killed mid-run and a gate that crashes are processes' own, in `work-tick-process.e2e.test.ts`.
 */
import { afterEach, test } from "node:test";
import type { TickGate } from "./work-tick-process.types.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { withEnvironment } from "../../lib/stand-ins/environment-fixture.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { inDirectory } from "../../ticks/work-tick-health-fixture.ts";
import { TICK_KILLED, TICK_RECORD_FILE, readTickRecordState, tickMarkerPath, writeStartMarker } from "../../ticks/work-tick-health.ts";
import { tickHere } from "../../work-tick-cost/tick-in-process.test.support.ts";

afterEach(() => forgetActivation());

/**
 * One tick with the slow limit at one second.
 * @param directory the folder of the tick
 * @param gate the gate, which takes longer than that
 */
function slowTick(directory: string, gate: TickGate): ReturnType<typeof tickHere> {
  const read: ReturnType<typeof tickHere>[] = [];
  withEnvironment({ A11Y_TICK_SLOW_SECONDS: "1" }, () => {
    read.push(tickHere(directory, { gate, host: hostRefusingRows() }));
  });
  return read[0]!;
}

/**
 * A code host that refuses to create the tick's standing row.
 * @returns the fake, refusing
 */
function hostRefusingRows() {
  const host = createFakeCodeHost();
  host.rowsWorld.failures.set("createRow", new Error("HTTP 403"));
  return host;
}

const slowGate = () => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1300);
  return {};
};

test("#3567 CONTROL, through the tick: an ordinary tick tells nobody, and leaves no marker behind", () => inDirectory((directory) => {
  const ran = tickHere(directory);
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(ran.delivered, []);
  assert.equal(ran.markerLeft, false, "a tick that ends by itself clears its marker");
}));

test("agent-org#1208, through the tick: a tick over the limit wakes NOBODY, says its record is unwritten (this tick has no `gh` on its PATH, so the row can be neither written nor created), and clears its marker", () => inDirectory((directory) => {
  const ran = slowTick(directory, slowGate);
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(ran.delivered, [], "a slow tick is recorded, not delivered");
  assert.match(ran.stderr, /TICK RECORD NOT WRITTEN/);
  assert.notEqual(readTickRecordState(join(directory, TICK_RECORD_FILE)).unwritten, null, "the refusal is state, which org-health reads");
  assert.equal(ran.markerLeft, false);
}));

test("#3567: a tick that finds a killed tick's marker hands `wake` one order about it, and the next hands none", () => inDirectory((directory) => {
  writeStartMarker(tickMarkerPath(join(directory, "ledger.jsonl")), { at: Date.now() - 60_000, pid: 2 ** 22 + 1 });
  const next = tickHere(directory);
  assert.equal(next.status, 0, next.stderr);
  assert.equal(next.delivered.length, 1, next.stderr);
  const order = JSON.parse(next.delivered[0]!);
  assert.deepEqual([order.subject, order.session], [TICK_KILLED, "ceo"]);
  assert.deepEqual(tickHere(directory).delivered, [], "read, and cleared");
}));

test("#3567: a gate that ended with the crash status leaves no marker behind", () => inDirectory((directory) => {
  const ran = tickHere(directory, { gate: () => ({ status: 70 }) });
  assert.equal(ran.status, 70, ran.stderr);
  assert.equal(ran.markerLeft, false);
}));

test("#3567: what the gate and `wake` said is on the tick's own streams, and `wake`'s count is on the cost line", () => inDirectory((directory) => {
  const ran = tickHere(directory, { gate: () => ({ status: 1, stderr: "the gate said\n" }), wake: () => ({ stdout: "WOKE a\nWOKE b\n" }) });
  assert.match(ran.stderr, /^the gate said$/m);
  assert.match(ran.stdout, /^WOKE a$/m);
  assert.equal(ran.lines[0].wakes, 2);
}));
