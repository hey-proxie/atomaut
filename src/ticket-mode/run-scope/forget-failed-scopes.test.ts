/** HEY-467: the board clears the failed scopes of commands that `budget run` left, and says a stop for memory that no log holds */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { PoolContext } from "../pool/pool-context.types.ts";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import { forgetFailedScopes } from "./forget-failed-scopes.ts";
import type { FailedScope, QueueChange } from "./forget-failed-scopes.types.ts";
import type { ScopeSeams } from "./scope.types.ts";

const GB = 1024 ** 3;
const UNIT = "agent-org-run-HEY_1";
const scope = (unit: string, over: Partial<FailedScope> = {}): FailedScope => ({ name: `${unit}-cmd-1797800000000123.scope`, result: "oom-kill", peakBytes: 3 * GB, capBytes: 3 * GB, ...over });

/** A board whose queue holds `HEY-1` in `phase` with `log`, passed over `passes` times with `failed` listed, each clearing refused when `refuse`, the queue's tickets being `entries`: what was cleared, its log's events and its own lines. */
async function pass(failed: FailedScope[], { passes = 2, phase = "running", log = [] as unknown[] | null, refuse = false, entries = [{ ticket: { key: "HEY-1" } }] as object[] } = {}) {
  const cleared: string[] = [];
  let queue = { entries: entries.map((entry) => ({ ...entry, phase })), runLog: log === null ? {} : { "HEY-1": log } } as unknown as Queue;
  const store = { get: () => queue, update: (change: QueueChange) => void (queue = change(queue)), set: (next: Queue) => void (queue = next) };
  const context = { store, now: () => 1_797_800_038_000 } as unknown as PoolContext;
  const seams = { resetFailed: async (unit: string) => {
    if (refuse) throw new Error("refused");
    cleared.push(unit);
  } } as unknown as ScopeSeams;
  const said: string[] = [];
  const lines = await logged(async () => {
    for (let at = 0; at < passes; at += 1) await forgetFailedScopes(context, seams, { failed, units: new Set([UNIT]), say: (_subject, line) => void said.push(line) });
  });
  return { cleared, said, lines, events: logOf(queue, "HEY-1").filter((event) => event.kind === "command-stopped") };
}

test("HEY-467: a scope failed at two passes is logged on its run and cleared; at one pass it is left alone", async () => {
  const once = await pass([scope(UNIT)], { passes: 1 });
  assert.deepEqual(once.cleared, []);
  const made = await pass([scope(UNIT)]);
  assert.deepEqual(made.cleared, [scope(UNIT).name]);
  assert.deepEqual(made.events.map((event) => ({ ...event, at: 0 })), [{ kind: "command-stopped", command: scope(UNIT).name, pid: 123, resource: "memory", heldMs: 38_000, figure: "3.0 GB", at: 0 }]);
});

test("HEY-467: another board's scope and a break-check's are left alone, and one of a run with no folder is cleared", async () => {
  const check = { ...scope(UNIT), name: `${UNIT}-cmd-1797800000000123-break-check.scope` };
  const reviewer = scope("agent-org-run-reviewer_5");
  const made = await pass([scope("agent-org-run-HEY_9"), check, reviewer]);
  assert.deepEqual(made.cleared, [reviewer.name]);
  assert.equal(made.said.length, 1);
});

test("HEY-467: a stop already on the run's log is cleared with no second event, and a finished run's with one line in the board's log", async () => {
  const already = { at: 1, kind: "command-stopped", command: "sw", pid: 123, resource: "memory", heldMs: 1, figure: "3.0 GB" };
  const known = await pass([scope(UNIT)], { log: [already] });
  assert.deepEqual([known.cleared.length, known.events.length, known.said], [1, 1, []]);
  const finished = await pass([scope(UNIT)], { phase: "done" });
  assert.deepEqual([finished.cleared.length, finished.events.length, finished.said], [1, 0, [`${UNIT}: its command in ${scope(UNIT).name} was stopped for memory at 3.0 GB`]]);
});

test("HEY-467: a scope that failed under its cap is cleared and not said, and a refused clearing is said", async () => {
  const under = await pass([scope(UNIT, { peakBytes: GB })]);
  assert.deepEqual([under.cleared.length, under.events.length, under.said], [1, 0, []]);
  const refused = await pass([scope(UNIT, { result: "timeout" })], { refuse: true });
  assert.match(refused.said[0]!, /was not cleared \(refused\)/);
});

test("HEY-467: a stop is found on the log of a ticket the queue no longer holds, and a live run with no log is logged", async () => {
  const already = { at: 1, kind: "command-stopped", command: "sw", pid: 123, resource: "memory", heldMs: 1, figure: "3.0 GB" };
  const gone = await pass([scope(UNIT)], { log: [already], entries: [] });
  assert.deepEqual([gone.cleared.length, gone.said], [1, []]);
  const unlogged = await pass([scope(UNIT)], { log: null });
  assert.equal(unlogged.events.length, 1);
});

test("HEY-467: only an oom-kill is said, and only a memory stop of the same pid counts as said already", async () => {
  const timedOut = await pass([scope(UNIT, { result: "timeout" })]);
  assert.equal(timedOut.events.length, 0);
  const held = { at: 1, kind: "command-stopped", command: "sw", pid: 123, resource: "io", heldMs: 1, figure: "3.0 GB" };
  for (const other of [held, { ...held, resource: "memory", pid: 9 }]) {
    const { events } = await pass([scope(UNIT)], { log: [other] });
    assert.equal(events.length, 2);
  }
});
