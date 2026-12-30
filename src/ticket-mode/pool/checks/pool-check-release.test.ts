import assert from "node:assert/strict";
import { test } from "node:test";

import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import type { CheckRecord } from "../../after-merge/checks.ts";
import { OTHER_REPOSITORY_GRACE_MS } from "../../after-merge/due/installed.ts";
import { afterMergeChecksPath, loadChecks, saveChecks } from "../../after-merge/store.ts";
import { poolWorkSettled } from "../../pool-settle/pool-settled-fixture.ts";
import type { RunEvent } from "../../queue/run-log.types.ts";
import { poolFixture } from "../pool-fixture.ts";

const HOUR = 60 * 60_000;
const MINUTE = 60_000;
const MERGED_AT = 10 * HOUR;
const REPOSITORY = "a11ign/screenreader-worker";
const merged: Record<string, readonly RunEvent[]> = { "HEY-33": [{ kind: "merged", url: `https://github.com/${REPOSITORY}/pull/232`, commit: "abc", at: MERGED_AT }] };

const check = (more: Partial<CheckRecord> = {}): CheckRecord => ({
  id: "HEY-33#1", key: "HEY-33", url: null, line: "On the agents host after the release, the doctor shows one version.", owner: null, runner: "agent", listedAt: 1000, state: "open", ...more,
});

const settledAll = async (): Promise<void> => poolWorkSettled();

/** The releases the sweep read for a board whose one check is `one`. */
async function releaseReads(one: CheckRecord): Promise<readonly string[]> {
  const board = world(one);
  await board.sweep();
  return board.codeHost.calls.filter((call) => call.startsWith("readReleasesHolding"));
}

/** A board that merged `screenreader-worker#232` a minute ago, whose one check is `one`, over the fake code host, which publishes releases of that repository holding nothing. */
function world(one: CheckRecord = check()) {
  const clock = { at: MERGED_AT + MINUTE };
  const codeHost = createFakeCodeHost();
  const releases = { publishes: true, held: [] as string[] };
  codeHost.releases.releases.set(REPOSITORY, releases);
  const made = poolFixture({ keys: [], max: 3, now: () => clock.at, tickets: { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." } } });
  const pool = made.restart({ codeHost });
  const path = afterMergeChecksPath(made.settings.stateDir);
  saveChecks(path, { checks: { [one.id]: one } });
  made.store.set({ ...made.store.get(), runLog: merged });
  const sweep = async () => { await pool.refreshTracker(); await settledAll(); };
  const unfinished = () => (made.store.get().writers ?? []).filter((run) => run.phase !== "finished").map(({ mode }) => mode);
  return { clock, releases, codeHost, path, sweep, unfinished, checkNow: () => loadChecks(path).checks[one.id] };
}

test("HEY-469: a check waits for a release while none holds the merge, and the sweep after one does queues its verifier run", async () => {
  const board = world();
  await board.sweep();
  assert.deepEqual([board.checkNow().waitingFor, board.unfinished()], ["release", []]);
  board.releases.held.push("abc");
  board.clock.at += 2 * MINUTE;
  await board.sweep();
  assert.deepEqual(board.unfinished(), ["verify"]);
  assert.deepEqual(board.codeHost.calls.filter((call) => call.startsWith("readReleasesHolding")), [`readReleasesHolding ${REPOSITORY} abc`, `readReleasesHolding ${REPOSITORY} abc`]);
});

test("HEY-469: a merge no release holds still waits after the hour", async () => {
  const board = world();
  board.clock.at = MERGED_AT + 2 * OTHER_REPOSITORY_GRACE_MS;
  await board.sweep();
  assert.deepEqual([board.checkNow().waitingFor, board.unfinished()], ["release", []]);
});

test("HEY-469: a check that has a dueAt is never sent back to wait for a release, and no release is read for it", async () => {
  const board = world(check({ dueAt: MERGED_AT + 2 * HOUR }));
  await board.sweep();
  assert.equal(board.checkNow().waitingFor, undefined);
  board.clock.at = MERGED_AT + 2 * HOUR;
  await board.sweep();
  assert.deepEqual(board.unfinished(), ["verify"]);
  assert.deepEqual(board.codeHost.calls.filter((call) => call.startsWith("readReleasesHolding")), []);
});

test("HEY-469: a board watch that has not begun waits for the release, and begins when one holds the merge", async () => {
  const board = world(check({ runner: "board", observe: { spec: { kind: "merge-queue", repository: REPOSITORY, pass: "absent", windowMs: 24 * HOUR }, from: 1000 } }));
  await board.sweep();
  assert.equal(board.checkNow().observe?.began, undefined);
  board.releases.held.push("abc");
  board.clock.at += 2 * MINUTE;
  await board.sweep();
  assert.equal(board.checkNow().observe?.began, board.clock.at);
});

test("HEY-469: a watch for an event waits for no install, and no release is read for it", async () => {
  const board = world(check({ runner: "board", observe: { spec: { kind: "queue-merge", repository: REPOSITORY }, from: MERGED_AT } }));
  await board.sweep();
  assert.deepEqual(board.codeHost.calls.filter((call) => call.startsWith("readReleasesHolding")), []);
});

const READ = [`readReleasesHolding ${REPOSITORY} abc`];
const WINDOW = { kind: "merge-queue", repository: REPOSITORY, pass: "absent", windowMs: 24 * HOUR } as const;

test("HEY-469: releases are read for an agent check no run holds and for a board window not begun, and for no other check", async () => {
  assert.deepEqual(await releaseReads(check()), READ);
  assert.deepEqual(await releaseReads(check({ verifier: { run: null, tries: 1 } })), READ);
  assert.deepEqual(await releaseReads(check({ needs: { capability: "plant-failing-unit", why: "x", routedTo: "here" } })), READ);
  assert.deepEqual(await releaseReads(check({ runner: "board", observe: { spec: WINDOW, from: MERGED_AT } })), READ);
  assert.deepEqual(await releaseReads(check({ verifier: { run: "c1", tries: 1 } })), []);
  assert.deepEqual(await releaseReads(check({ needs: { capability: "mac", why: "x" } })), []);
  assert.deepEqual(await releaseReads(check({ runner: "board", observe: { spec: WINDOW, from: MERGED_AT, began: MERGED_AT } })), []);
  assert.deepEqual(await releaseReads(check({ runner: "board" })), []);
  assert.deepEqual(await releaseReads(check({ runner: "person" })), []);
  assert.deepEqual(await releaseReads(check({ state: "passed", closedBy: "agent", closedAt: MERGED_AT })), []);
});

test("HEY-469: a board check with a dueAt is not read as installed by it", async () => {
  const board = world(check({ runner: "board", dueAt: MERGED_AT, observe: { spec: WINDOW, from: MERGED_AT } }));
  await board.sweep();
  assert.equal(board.checkNow().observe?.began, undefined);
});

test("HEY-469: a check a sweep routes to a runner, or hands to an agent, is read for in that sweep and not queued ahead of its release", async () => {
  const parked = world(check({ needs: { capability: "plant-failing-unit", why: "x" } }));
  const watched = world(check({ runner: "board", observe: { spec: { kind: "review", url: `https://github.com/${REPOSITORY}/pull/1` }, from: MERGED_AT } }));
  watched.clock.at = MERGED_AT + 8 * 24 * HOUR;
  parked.clock.at = MERGED_AT + 2 * OTHER_REPOSITORY_GRACE_MS;
  await parked.sweep();
  await watched.sweep();
  assert.deepEqual([parked.checkNow().waitingFor, parked.unfinished()], ["release", []]);
  assert.deepEqual([watched.checkNow().waitingFor, watched.unfinished()], ["release", []]);
});

test("HEY-469: a board check that watches nothing does not stop the read for the checks beside it", async () => {
  const board = world(check());
  const beside = check({ id: "HEY-33#2", runner: "board" });
  saveChecks(board.path, { checks: { [beside.id]: beside, "HEY-33#1": check() } });
  await board.sweep();
  assert.deepEqual(board.codeHost.calls.filter((call) => call.startsWith("readReleasesHolding")), READ);
});
