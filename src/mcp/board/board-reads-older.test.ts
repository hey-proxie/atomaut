/** The board and the tools can be a version apart: what one writes as null and another leaves out is read the same. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { readConfig, readHealth, readQueue, readSearch } from "./board-reads.ts";
import { fakeBoard } from "./fake-board.test.support.ts";

const found = { key: "K-1", title: "t", status: "Todo", project: null };

test("a health answer that writes null for what the board has none of reads as one that leaves it out", async () => {
  const written = { figures: null, watchdog: null, load: null, eventSources: null };
  assert.deepEqual(await readHealth(fakeBoard({ "GET /api/health": written })), {});
  assert.deepEqual(await readHealth(fakeBoard({ "GET /api/health": {} })), {});
});

test("figures whose run times are null read as figures that leave them out", async () => {
  const runs = { startable: 0, holding: null, holdingForMs: null, startableForMs: null, idleHeldForMs: null };
  const { figures } = await readHealth(fakeBoard({ "GET /api/health": { figures: { runs } } }));
  assert.deepEqual(figures?.runs, { startable: 0, holding: null });
});

test("a queue no hold names, a board with no version and an unassigned ticket read the same written as null or left out", async () => {
  const queue = { entries: [], max: 1 };
  assert.deepEqual(await readQueue(fakeBoard({ "GET /api/queue": { ...queue, held: null } })), queue);
  assert.deepEqual(await readConfig(fakeBoard({ "GET /api/config": { version: null, max: 1 } })), { max: 1 });
  assert.deepEqual(await readSearch(fakeBoard({ "GET /api/search?q=t": [{ ...found, assignee: null }] }), "t"), [found]);
});
