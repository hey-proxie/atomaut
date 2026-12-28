/** HEY-530: the refresh a merged end asks for, and the timer's, are never two at a time. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { JOINED_MS, serialRefresh } from "./merged-end-refresh.ts";
import type { Release } from "./merged-end-refresh.types.ts";

function held() {
  const releases: Release[] = [];
  const refresh = () => new Promise<void>((resolve) => { releases.push(resolve); });
  const clock = { ms: 0 };
  return { releases, clock, ...serialRefresh(refresh, () => clock.ms) };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("HEY-530: a timer's refresh joins the one under way", async () => {
  const { releases, timed } = held();
  const both = [timed(), timed()];
  assert.equal(releases.length, 1);
  releases[0]();
  await Promise.all(both);
});

test("HEY-530: a merged end during a refresh has exactly one more follow it, and one after it starts a new one", async () => {
  const { releases, timed, owed } = held();
  const running = timed();
  void owed();
  void owed();
  assert.equal(releases.length, 1);
  releases[0]();
  await flush();
  assert.equal(releases.length, 2);
  releases[1]();
  await running;
  assert.equal(releases.length, 2);
  const later = owed();
  releases[2]();
  await later;
  assert.equal(releases.length, 3);
});

test("HEY-530: a refresh that fails leaves the next one free to start", async () => {
  let calls = 0;
  const refused = async () => { calls += 1; throw new Error("refused"); };
  const { timed } = serialRefresh(refused, () => 0);
  await assert.rejects(timed(), /refused/);
  await assert.rejects(timed(), /refused/);
  assert.equal(calls, 2);
});

test("HEY-530: a refresh under way as long as the timer's interval is not joined, so a hung one stops no later refresh", async () => {
  const { releases, clock, timed } = held();
  void timed();
  clock.ms = JOINED_MS - 1;
  void timed();
  assert.equal(releases.length, 1);
  clock.ms = JOINED_MS;
  const next = timed();
  assert.equal(releases.length, 2);
  releases[1]();
  await next;
});

test("HEY-530: a hung refresh that ends after another took its place runs none of what that one owes", async () => {
  const { releases, clock, timed, owed } = held();
  const hung = timed();
  clock.ms = JOINED_MS;
  void timed();
  void owed();
  releases[0]();
  await hung;
  assert.equal(releases.length, 2);
});
