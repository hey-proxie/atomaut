// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a state file in a temporary directory; the auto-update is a stand-in and nothing is spawned
/** HEY-280: the board lists an auto-update that is not registered, does not run or has not checked for an hour, and starts one whose rename was cut short */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import { boardSignalsPath, loadSignals } from "../board-signals/store.ts";
import { SOURCES } from "../board-signals/sweep.ts";
import { FIRST_UPDATE_MS, START_EVERY_MS, syncAutoUpdate } from "./sweep.ts";
import type { StatusFile } from "../../install/update/update-safety.types.ts";
import type { World, WorldCase, WorldOverride } from "./sweep.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOW = Date.parse("2026-12-22T16:00:00.000Z");

const checkedAgo = (ms: number): StatusFile => ({ kind: "status", status: { checkedAt: new Date(NOW - ms).toISOString(), channel: "release", installed: "v0.423.2", latest: "v0.423.2", latestSince: "2026-12-19T13:00:00Z" } });

/** What a test moves of a board and its auto-update. */

/** A board in a directory of its own that has been up for a day, with an auto-update that runs and checked 5 minutes ago, unless `over` says otherwise. */
function board(over: Partial<World> = {}) {
  const world: World = { state: "running", status: checkedAgo(5 * MINUTE), startedAt: NOW - DAY, failure: null, now: NOW, ...over };
  const starts: number[] = [];
  const stateDirectory = temporaryDirectory("auto-update-watch-");
  const autoUpdate = { startedAt: world.startedAt, state: async () => world.state, status: () => world.status, start: async () => { starts.push(world.now); return world.failure; } };
  const context = { settings: { stateDir: stateDirectory }, now: () => world.now, deps: { autoUpdate } } as unknown as PoolContext;
  const items = () => attentionItems({ asks: [], queue: { entries: [], max: 10 }, health: null, signals: loadSignals(stateDirectory) }, world.now);
  return { world, starts, stateDirectory, look: async () => { await syncAutoUpdate(context); return items(); } };
}

testEach("HEY-280: an auto-update that stopped is one item for the managing agent", [
  { name: "not registered", over: { state: "not-registered" }, reason: "the auto-update is not registered on this host, so no release reaches it" },
  { name: "stopped though its timer is enabled", over: { state: "stopped" }, reason: "the auto-update is registered on this host and does not run, so no release reaches it" },
  { name: "last checked 61 minutes ago", over: { status: checkedAgo(61 * MINUTE) }, reason: "the auto-update last checked 1 h 1 min ago, and it should check every 10 minutes" },
  { name: "last checked 3 days ago, with a state that cannot be read", over: { state: "unknown", status: checkedAgo(3 * DAY) }, reason: "the auto-update last checked 3 d 0 h ago, and it should check every 10 minutes" },
  { name: "no check on record for a day", over: { status: { kind: "absent" } }, reason: "the auto-update has recorded no check since the board started 1 d 0 h ago, and it should check every 10 minutes" },
  { name: "a status file that cannot be read", over: { status: { kind: "unreadable", why: "it is not valid JSON" } }, reason: "the auto-update has recorded no check since the board started 1 d 0 h ago (its status file cannot be read: it is not valid JSON), and it should check every 10 minutes" },
] satisfies WorldCase[], async ({ over, reason }) => {
  const items = await board(over).look();
  assert.deepEqual(items.map((item) => [item.kind, item.lane, item.key, item.reason]), [["auto-update-stopped", "watching", null, reason]]);
});

testEach("HEY-280: an auto-update that is well, or off on purpose, is no item, and nothing is written", [
  { name: "last checked 59 minutes ago", over: { status: checkedAgo(59 * MINUTE) } },
  { name: "turned off on purpose, 3 days ago", over: { state: "off", status: checkedAgo(3 * DAY) } },
  { name: "a state that cannot be read, and a fresh check", over: { state: "unknown" } },
  { name: "an old check on a host that has just started", over: { status: checkedAgo(3 * DAY), startedAt: NOW - FIRST_UPDATE_MS + 1 } },
  { name: "no check on record, 59 minutes after the start", over: { status: { kind: "absent" }, startedAt: NOW - 59 * MINUTE } },
] satisfies WorldOverride[], async ({ over }) => {
  const { look, stateDirectory } = board(over);
  assert.deepEqual(await look(), []);
  assert.equal(existsSync(boardSignalsPath(stateDirectory)), false);
});

test("HEY-280: each item says what to do, an old check since when it was made, and a missing timer since it was first seen", async () => {
  const { world, look } = board({ state: "not-registered" });
  await look();
  world.now += 5 * MINUTE;
  const [missing] = await look();
  assert.deepEqual([missing.since, missing.act], [NOW, "atomaut start auto-update on the host, or atomaut stop auto-update to say it is off on purpose"]);
  Object.assign(world, { state: "running", status: checkedAgo(2 * DAY) });
  const [old] = await look();
  assert.deepEqual([old.since, old.act], [NOW - 2 * DAY, "read the auto-update service's log on the host, then run atomaut update"]);
});

test("HEY-280: a host that slept with its board up has 15 minutes for its first update before an old check is listed", async () => {
  const { world, look } = board();
  assert.deepEqual(await look(), []);
  world.now = NOW + 8 * 60 * MINUTE;
  assert.deepEqual(await look(), []);
  world.now += FIRST_UPDATE_MS;
  const listed = await look();
  assert.equal(listed.length, 1);
});

test("HEY-280: a rename that was cut short is started once, not again within 10 minutes, and its item goes when the timer runs", async () => {
  const { world, starts, look } = board({ state: "cut-short", status: checkedAgo(3 * DAY) });
  const stillCutShort = await look();
  assert.deepEqual(stillCutShort.map(({ reason }) => reason), ["the auto-update's rename was cut short; the board is starting it again"]);
  world.now = NOW + START_EVERY_MS - 1;
  const afterRetry = await look();
  assert.equal(afterRetry.length, 1);
  assert.deepEqual(starts, [NOW]);
  world.now = NOW + START_EVERY_MS;
  await look();
  assert.deepEqual(starts, [NOW, NOW + START_EVERY_MS]);
  Object.assign(world, { state: "running", status: { kind: "status", status: { channel: "release", installed: "v0.427.3", latest: "v0.427.3", latestSince: "", checkedAt: new Date(world.now).toISOString() } } });
  assert.deepEqual(await look(), []);
});

test("HEY-280: a look made while the start still runs does not start the auto-update again", async () => {
  const { starts, look } = board({ state: "cut-short" });
  await Promise.all([look(), look()]);
  assert.deepEqual(starts, [NOW]);
});

test("HEY-280: a start that failed leaves the item, with the reason, until the next one", async () => {
  const { world, look } = board({ state: "cut-short", failure: "atomaut: there is no host file" });
  const failed = "the auto-update's rename was cut short, and the board could not start it again: atomaut: there is no host file";
  const firstFailure = await look();
  assert.deepEqual(firstFailure.map(({ reason }) => reason), [failed]);
  world.now += MINUTE;
  const secondFailure = await look();
  assert.deepEqual(secondFailure.map(({ reason, since }) => [reason, since]), [[failed, NOW]]);
});

test("HEY-280: the auto-update is one of the board's sources, and a board that does not watch it writes nothing", async () => {
  assert.ok(SOURCES.some(({ sync }) => sync === syncAutoUpdate));
  const stateDirectory = temporaryDirectory("auto-update-watch-");
  await syncAutoUpdate({ settings: { stateDir: stateDirectory }, now: () => NOW, deps: {} } as unknown as PoolContext);
  assert.equal(existsSync(boardSignalsPath(stateDirectory)), false);
});
