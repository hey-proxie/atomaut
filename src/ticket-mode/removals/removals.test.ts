/**
 * HEY-574: the record of the tickets a person took off the board.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { healthOf, HOUR, NOW } from "../../mcp/board/board-cases.test.support.ts";
import { fakeBoard } from "../../mcp/board/fake-board.test.support.ts";
import { EMPTY_LEDGER, saveLedger, withFiled } from "../board-filing/ledger.ts";
import { operatorSweep } from "../operator/sweep.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent } from "../queue/run-log.ts";
import { openQueueFiles } from "../queue-store/files.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { createQueueStore } from "../queue-store/store.ts";
import { DEFAULT_OPERATOR } from "../settings/setting-defaults.ts";
import { clearRemovals, recordRemoval, removalsOf, settleRemovals } from "./removals.ts";

const opened = (directory: string) => {
  const files = openQueueFiles({ path: join(directory, "tickets", "queue.json"), max: 2, log: () => {} });
  return createQueueStore(files.queue, { save: files.save, changed: () => {}, err: () => {} });
};

test("a removal survives a restart, and the operator over the restarted board neither offers the ticket nor searches for it", async () => {
  const directory = temporaryDirectory("removals-");
  const first = opened(directory);
  first.set(recordRemoval(first.get(), "A11-9", { at: NOW - HOUR, who: "Ada" }));
  first.flush();
  const restarted = opened(directory);
  assert.deepEqual(restarted.get().removals, { "A11-9": { at: NOW - HOUR, who: "Ada" } });
  saveLedger(directory, withFiled(EMPTY_LEDGER, "stalled:A11-77", { key: "A11-9", now: NOW - 2 * HOUR, counted: true }));
  const board = fakeBoard({ "GET /api/session-asks": { at: NOW, asks: [] }, "GET /api/queue": { entries: [] }, "GET /api/health": healthOf({}), "GET /api/board-signals": { signals: [] },
    "GET /api/search?q=A11-9": [{ key: "A11-9", title: "stalled", status: "Todo", statusType: "unstarted", project: null }] });
  const asked: string[] = [];
  await operatorSweep({ settings: () => DEFAULT_OPERATOR, stateDir: directory, queue: restarted.get, tracker: {}, board, now: () => NOW, log: () => {},
    ask: async (prompt) => { asked.push(prompt); return { status: 0, stdout: "", stderr: "" }; } })();
  assert.deepEqual(asked, []);
  assert.deepEqual(board.calls.filter(({ path }) => path.startsWith("/api/search")), []);
});

/** A queue from before the record: A11-1 was removed, A11-2 was removed and queued again, and A11-3's run ended needs-human. */
function logged(): Queue {
  let queue = emptyQueue(2);
  queue = logEvent(queue, "A11-1", { at: 10, body: { kind: "removed" } });
  queue = logEvent(queue, "A11-2", { at: 11, body: { kind: "removed" } });
  queue = logEvent(queue, "A11-2", { at: 12, body: { kind: "queued", model: "opus", effort: "high", planFirst: false } });
  return logEvent(queue, "A11-3", { at: 13, body: { kind: "finished", outcome: "needs-human" } });
}

test("with no record yet, a ticket whose log ends in a removal counts as removed", () => {
  assert.deepEqual(removalsOf(logged()), { "A11-1": { at: 10, who: "a person" } });
});

test("the first record or clear writes the older removals with its own change, and from then on the log is not read", () => {
  assert.deepEqual(recordRemoval(logged(), "A11-4", { at: 20, who: "Ada" }).removals, { "A11-1": { at: 10, who: "a person" }, "A11-4": { at: 20, who: "Ada" } });
  assert.deepEqual(clearRemovals(logged(), ["A11-9"]).removals, { "A11-1": { at: 10, who: "a person" } });
  assert.deepEqual(clearRemovals(emptyQueue(2), []).removals, {}, "a clear with nothing to clear still sets the record");
  const cleared = clearRemovals(logged(), ["A11-1"]);
  assert.deepEqual(removalsOf(cleared), {});
});

test("a ticket with a run on the queue is not counted as removed, whatever its log ends in", () => {
  const entry = { ticket: { key: "A11-1" }, phase: "queued" } as Entry;
  assert.deepEqual(removalsOf({ ...logged(), entries: [entry] }), {});
});

test("writing the record out before the board takes a run off keeps the older removals", () => {
  assert.deepEqual(settleRemovals(logged()).removals, { "A11-1": { at: 10, who: "a person" } });
});
