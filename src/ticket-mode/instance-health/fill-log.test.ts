import assert from "node:assert/strict";
import { test } from "node:test";

import { FillLog } from "./fill-log.ts";
import { newFillState } from "./health-figures.ts";

test("a new log remembers nothing: no pass, no start, no hold, not stopping", () => {
  const log = new FillLog();
  assert.deepEqual(log.read(), newFillState());
  assert.equal(log.isStopping(), false);
  assert.equal(log.holdReason(), null);
});

test("a completed pass clears the early return an earlier pass recorded", () => {
  const log = new FillLog();
  log.gaveUp("tracker unreachable", 100);
  assert.deepEqual(log.read().early, { reason: "tracker unreachable", at: 100 });
  log.completed(200);
  assert.equal(log.read().completedAt, 200);
  assert.equal(log.read().early, null);
});

test("a hold keeps when it began while one reason follows another, and ends when the reason goes (A11-473)", () => {
  const log = new FillLog();
  log.holds("queue paused", () => 100);
  log.holds("host loaded", () => 300);
  assert.equal(log.holdReason(), "host loaded");
  assert.equal(log.read().holdingSince, 100);
  log.holds(null, () => 400);
  assert.equal(log.holdReason(), null);
  assert.equal(log.read().holdingSince, null);
  log.holds("allowance spent", () => 500);
  assert.equal(log.read().holdingSince, 500);
});

test("the clock is read only when a hold begins, not while one goes on or when none holds", () => {
  const log = new FillLog();
  let reads = 0;
  const clock = () => { reads += 1; return 100; };
  log.holds(null, clock);
  log.holds("queue paused", clock);
  log.holds("host loaded", clock);
  assert.equal(reads, 1);
});

test("the held runs, the latest start and a stop are each remembered", () => {
  const log = new FillLog();
  log.held([{ key: "A-1", reason: "blockers unread" }]);
  log.started(700);
  log.stop();
  assert.deepEqual(log.read().held, [{ key: "A-1", reason: "blockers unread" }]);
  assert.equal(log.read().lastStartAt, 700);
  assert.equal(log.isStopping(), true);
});

test("what read gives is a copy: a later report does not change it", () => {
  const log = new FillLog();
  const before = log.read();
  log.started(700);
  assert.equal(before.lastStartAt, null);
});

test("HEY-49: a startable stretch begins when the count goes from none to some, keeps while some stay, and ends when none is", () => {
  const log = new FillLog();
  log.startable(0, 100);
  assert.equal(log.read().startableSince, null);
  log.startable(2, 200);
  log.startable(1, 300);
  assert.equal(log.read().startableSince, 200);
  log.startable(0, 400);
  assert.equal(log.read().startableSince, null);
  log.startable(1, 500);
  assert.equal(log.read().startableSince, 500);
});

test("HEY-271: startable stretches add up, the time between them does not count, and a start sets the total to 0", () => {
  const log = new FillLog();
  assert.equal(log.startableInAllMs(50), 0);
  log.startable(1, 100);
  assert.equal(log.startableInAllMs(130), 30);
  log.startable(0, 150);
  assert.equal(log.startableInAllMs(900), 50);
  log.startable(1, 1000);
  assert.equal(log.startableInAllMs(1020), 70);
  log.startable(0, 1040);
  assert.equal(log.startableInAllMs(2000), 90);
  log.started(2000);
  assert.equal(log.startableInAllMs(3000), 0);
});

test("HEY-271: a start during an open stretch counts only the time after that start", () => {
  const log = new FillLog();
  log.startable(2, 100);
  log.started(400);
  assert.equal(log.startableInAllMs(450), 50);
  log.startable(0, 500);
  assert.equal(log.startableInAllMs(900), 100);
});

test("HEY-271: a reading dated before the last start takes nothing from the total", () => {
  const log = new FillLog();
  log.startable(1, 100);
  log.started(400);
  assert.equal(log.startableInAllMs(300), 0);
  log.startable(0, 300);
  assert.equal(log.startableInAllMs(900), 0);
});
