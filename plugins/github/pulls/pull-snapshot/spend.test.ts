import assert from "node:assert/strict";
import { test } from "node:test";

import type { AsyncGh } from "../../index.types.ts";
import { createPullSnapshots } from "../pull-snapshot.ts";
import type { PullSnapshots } from "../pull-snapshot.types.ts";
import { clock } from "../pull-snapshot-fixture.ts";
import { EVENT_FED_TTL_MS, EVENT_HEARD_MS, FAILURE_TTL_MS, LOW_ALLOWANCE_TTL_MS, SNAPSHOT_TTL_MS } from "./lifetimes.ts";
import { spendOf } from "./spend.ts";
import type { Second } from "./spend.types.ts";

const LIMIT = 5000;
const REPOSITORY = "o/r";
const PAGE = 10;
const LIST_COST = 6;
const HOUR_MS = 3_600_000;
const STEP_MS = 1000;

const node = (number: number, title: string) => ({ number, state: "OPEN", title, author: { login: "a", __typename: "User" } });

async function titleOf(snapshots: PullSnapshots, number: number): Promise<string | undefined> {
  const read = await snapshots.pull(REPOSITORY, number);
  return read?.node.title;
}

/** An hour of a board over 40 open pull requests: it looks every 30 s, and an event names one of them every `eventEvery` ms (never when 0). */
async function hourAt(eventEvery: number): Promise<number> {
  const world = github(40);
  const time = clock();
  const snapshots = createPullSnapshots({ gh: world.gh, now: time.now });
  for (let at = 0; at < HOUR_MS; at += STEP_MS) {
    await secondAt({ snapshots, eventEvery, at });
    time.advance(STEP_MS);
  }
  return world.charged.points;
}

/** What happens to `snapshots` in the second that starts `at`, with an event every `eventEvery` ms. */
async function secondAt({ snapshots, eventEvery, at }: Second): Promise<void> {
  if (eventEvery > 0 && at % eventEvery === 0) snapshots.forget(REPOSITORY, (at / STEP_MS % 40) + 1, { fromEvent: true });
  if (at % 30_000 === 0 || eventEvery > 0) await snapshots.snapshot(REPOSITORY);
}

/** A GitHub with `open` pull requests that charges as GitHub does (6 points a page of the list, 1 for one pull request), keeps what it charged, and says `remaining` is left. */
function github(open: number, remaining = () => LIMIT - 1) {
  const titles = new Map(Array.from({ length: open }, (_, at) => [at + 1, "first"]));
  const closed = new Set<number>();
  const charged = { points: 0, lists: 0, singles: 0 };
  const gh: AsyncGh = async (arguments_) => {
    const value = (name: string) => arguments_.find((each) => each.startsWith(`${name}=`))?.slice(name.length + 1);
    const isList = value("query")?.includes("pullRequests(states: OPEN") === true;
    const cost = isList ? LIST_COST : 1;
    charged.points += cost;
    charged[isList ? "lists" : "singles"] += 1;
    const rateLimit = { cost, remaining: remaining(), limit: LIMIT, resetAt: "2027-01-02T00:00:00Z" };
    if (!isList) {
      const number = Number(value("number"));
      return JSON.stringify({ data: { rateLimit, repository: { isPrivate: false, pullRequest: { ...node(number, titles.get(number) ?? "none"), state: closed.has(number) ? "MERGED" : "OPEN" } } } });
    }
    const numbers = titles.keys().filter((number) => !closed.has(number)).toArray();
    const from = Number(value("after") ?? 0);
    const pageInfo = { hasNextPage: from + PAGE < numbers.length, endCursor: String(from + PAGE) };
    return JSON.stringify({ data: { rateLimit, repository: { isPrivate: false, pullRequests: { pageInfo, nodes: numbers.slice(from, from + PAGE).map((number) => node(number, titles.get(number) ?? "none")) } } } });
  };
  return { gh, charged, titles, closed };
}

for (const [name, eventEvery] of [["no event arrives", 0], ["an event arrives a minute", 60_000], ["an event arrives every second", 1000]] as const) {
  test(`HEY-692: over an hour at 40 open pull requests the board spends at most half of the allowance when ${name}`, async () => {
    const spent = await hourAt(eventEvery);
    assert.ok(spent <= LIMIT / 2, `${spent} points`);
  });
}

test("HEY-692: an event makes the pull request it names be read alone, and the list stays", async () => {
  const world = github(3);
  const snapshots = createPullSnapshots({ gh: world.gh, now: clock().now });
  await snapshots.snapshot(REPOSITORY);
  world.titles.set(2, "second");
  snapshots.forget(REPOSITORY, 2, { fromEvent: true });
  const listed = await snapshots.snapshot(REPOSITORY);
  assert.equal(listed?.pulls.get(2)?.title, "second");
  assert.deepEqual([world.charged.lists, world.charged.singles], [1, 1]);
  assert.equal(await titleOf(snapshots, 2), "second");
  assert.equal(world.charged.singles, 1, "read once for one event");
});

test("HEY-692: a pull request an event says has merged leaves the open list with one read", async () => {
  const world = github(3);
  const snapshots = createPullSnapshots({ gh: world.gh, now: clock().now });
  await snapshots.snapshot(REPOSITORY);
  world.closed.add(2);
  snapshots.forget(REPOSITORY, 2, { fromEvent: true });
  const listed = await snapshots.snapshot(REPOSITORY);
  assert.deepEqual(listed?.pulls.keys().toArray(), [1, 3]);
  const merged = await snapshots.pull(REPOSITORY, 2);
  assert.equal(merged?.node.state, "MERGED");
  assert.equal(world.charged.singles, 1);
});

test("HEY-692: the list is the safety net every 5 minutes while events arrive, and is read sooner again once they stop", async () => {
  const world = github(1);
  const time = clock();
  const snapshots = createPullSnapshots({ gh: world.gh, now: time.now });
  snapshots.forget(REPOSITORY, 1, { fromEvent: true });
  await snapshots.snapshot(REPOSITORY);
  time.advance(EVENT_FED_TTL_MS - 1);
  await snapshots.snapshot(REPOSITORY);
  assert.equal(world.charged.lists, 1);
  time.advance(1);
  await snapshots.snapshot(REPOSITORY);
  assert.equal(world.charged.lists, 2);
  time.advance(EVENT_HEARD_MS);
  await snapshots.snapshot(REPOSITORY);
  time.advance(SNAPSHOT_TTL_MS);
  await snapshots.snapshot(REPOSITORY);
  assert.equal(world.charged.lists, 4);
});

test("HEY-692: a caller's own refresh is no event: the list is still read as on a host that hears none", async () => {
  const world = github(1);
  const time = clock();
  const snapshots = createPullSnapshots({ gh: world.gh, now: time.now });
  snapshots.forget(REPOSITORY, 1);
  await snapshots.snapshot(REPOSITORY);
  time.advance(SNAPSHOT_TTL_MS);
  await snapshots.snapshot(REPOSITORY);
  assert.equal(world.charged.lists, 2);
});

test("HEY-692: below 20% left the list slows down and events wait for it, and a caller's own read is still made", async () => {
  let left = LIMIT * 0.2;
  const world = github(2, () => left);
  const time = clock();
  const snapshots = createPullSnapshots({ gh: world.gh, now: time.now });
  await snapshots.snapshot(REPOSITORY);
  time.advance(SNAPSHOT_TTL_MS);
  left -= 1;
  await snapshots.snapshot(REPOSITORY);
  assert.equal(world.charged.lists, 2, "exactly 20% is not low");
  world.titles.set(1, "second");
  snapshots.forget(REPOSITORY, 1, { fromEvent: true });
  time.advance(LOW_ALLOWANCE_TTL_MS - 1);
  assert.equal(await titleOf(snapshots, 1), "first");
  assert.deepEqual([world.charged.lists, world.charged.singles], [2, 0]);
  snapshots.forget(REPOSITORY, 1);
  assert.equal(await titleOf(snapshots, 1), "second");
  assert.equal(world.charged.singles, 1);
});

test("HEY-692: a pull request whose read alone fails answers null and is not asked again for a while, and a newer event asks at once", async () => {
  const world = github(1);
  const time = clock();
  let isDown = false;
  const snapshots = createPullSnapshots({ gh: async (arguments_) => (isDown ? Promise.reject(new Error("HTTP 502")) : world.gh(arguments_)), now: time.now });
  await snapshots.snapshot(REPOSITORY);
  isDown = true;
  snapshots.forget(REPOSITORY, 1);
  assert.equal(await snapshots.pull(REPOSITORY, 1), null);
  isDown = false;
  assert.equal(await snapshots.pull(REPOSITORY, 1), null);
  time.advance(FAILURE_TTL_MS);
  assert.notEqual(await snapshots.pull(REPOSITORY, 1), null);
  assert.equal(world.charged.singles, 1);
});

test("HEY-692: a slow read that a newer event overtook does not put its older answer back", async () => {
  const world = github(1);
  const slow = Promise.withResolvers<boolean>();
  let isSlow = false;
  const gh: AsyncGh = async (arguments_) => {
    const answer = await world.gh(arguments_);
    if (isSlow) await slow.promise;
    return answer;
  };
  const snapshots = createPullSnapshots({ gh, now: clock().now });
  await snapshots.snapshot(REPOSITORY);
  snapshots.forget(REPOSITORY, 1);
  isSlow = true;
  const older = snapshots.pull(REPOSITORY, 1);
  isSlow = false;
  world.titles.set(1, "second");
  snapshots.forget(REPOSITORY, 1);
  assert.equal(await titleOf(snapshots, 1), "second");
  slow.resolve(true);
  await older;
  assert.equal(await titleOf(snapshots, 1), "second");
});

test("HEY-692: a list that was being read when a pull request was read alone does not bury the newer answer", async () => {
  const world = github(1);
  const slow = Promise.withResolvers<boolean>();
  const time = clock();
  let isSlow = false;
  const gh: AsyncGh = async (arguments_) => {
    const answer = await world.gh(arguments_);
    if (isSlow) await slow.promise;
    return answer;
  };
  const snapshots = createPullSnapshots({ gh, now: time.now });
  await snapshots.snapshot(REPOSITORY);
  time.advance(SNAPSHOT_TTL_MS);
  isSlow = true;
  const listing = snapshots.snapshot(REPOSITORY);
  isSlow = false;
  world.titles.set(1, "second");
  snapshots.forget(REPOSITORY, 1, { fromEvent: true });
  assert.equal(await titleOf(snapshots, 1), "second");
  slow.resolve(true);
  await listing;
  assert.equal(await titleOf(snapshots, 1), "second");
});

test("HEY-692: a list that fails to be read again is still served for a while after the life it had", async () => {
  const world = github(1);
  const time = clock();
  let isDown = false;
  const snapshots = createPullSnapshots({ gh: async (arguments_) => (isDown ? Promise.reject(new Error("HTTP 502")) : world.gh(arguments_)), now: time.now });
  snapshots.forget(REPOSITORY, 1, { fromEvent: true });
  await snapshots.snapshot(REPOSITORY);
  isDown = true;
  time.advance(EVENT_FED_TTL_MS);
  assert.notEqual(await snapshots.snapshot(REPOSITORY), null);
});

test("HEY-692: a low allowance stops counting at its reset, and a busy hour an hour later", () => {
  const time = clock();
  const resetsAt = time.now() + HOUR_MS;
  const answer = (cost: number, remaining: number) => JSON.stringify({ data: { rateLimit: { cost, remaining, limit: LIMIT, resetAt: new Date(resetsAt).toISOString() } } });
  const low = spendOf(time.now);
  low.note(answer(1, 10), false);
  const busy = spendOf(time.now);
  busy.note(answer(LIMIT * 0.4, LIMIT - 1), true);
  assert.deepEqual([low.isTight(), busy.isTight()], [true, true]);
  time.advance(HOUR_MS);
  assert.deepEqual([low.isTight(), busy.isTight()], [false, false]);
});
