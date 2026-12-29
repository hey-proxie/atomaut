import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { World } from "./overrun-pool.types.ts";
import { AT, jobAt, MINUTE, NOTHING_ON_HEAD, PAST, REPOSITORY, runningUi, START, world } from "./overrun-pool-fixture.ts";

test("HEY-548: a long run of a usually short check that still makes progress is left alone, and is stopped once it makes none", async () => {
  const board = world();
  board.checks.checkProgress.set(jobAt(1), { finishedAt: START + 13 * MINUTE, step: "pnpm ui:test" });
  await board.watch(14, runningUi(1, START));
  assert.deepEqual([board.checks.cancels, board.record(), board.card()], [[], undefined, null]);
  await board.watch(4, runningUi(1, START));
  assert.deepEqual(board.checks.cancels, [], "a step that ended 5 minutes ago still shows progress");
  await board.watch(1, runningUi(1, START));
  assert.deepEqual(board.checks.cancels, [[jobAt(1)]]);
  assert.equal(board.card(), `ui has run 19 min on ${AT}, with no step finished for 6 min (in "pnpm ui:test"), and its longest healthy run took 4: stopped, and it will be run again once`);
});

/** The card of `board` after one watch at which `ui`, 14 minutes in, is stopped. */
async function stoppedCard(board: World): Promise<string | null> {
  await board.watch(14, runningUi(1, START));
  assert.deepEqual(board.checks.cancels, [[jobAt(1)]]);
  return board.card();
}

test("HEY-548: a check whose newest step is old, or that has finished none, is stopped at the first watch past its limit", async () => {
  const old = world();
  old.checks.checkProgress.set(jobAt(1), { finishedAt: START + MINUTE, step: null });
  assert.equal(await stoppedCard(old), `ui has run 14 min on ${AT}, with no step finished for 13 min, and its longest healthy run took 4: stopped, and it will be run again once`);
  assert.equal("step" in present(old.record()?.rerun?.overrun, "the overrun on the record").checks[0], false, "no step in progress leaves none on the record");
  const none = world();
  none.checks.checkProgress.set(jobAt(1), { finishedAt: null, step: "Set up job" });
  assert.match(await stoppedCard(none) ?? "", /with no step finished for 14 min \(in "Set up job"\)/);
});

test("HEY-548: a check whose steps are not read, refused or unsupported is stopped at the first watch past its limit", async () => {
  const unread = `ui has run 14 min on ${AT}, and its longest healthy run took 4 (its steps could not be read): stopped, and it will be run again once`;
  assert.equal(await stoppedCard(world()), unread);
  const refused = world();
  refused.host.readCheckProgress = async () => { throw new Error("HTTP 502"); };
  assert.equal(await stoppedCard(refused), unread);
  const older = world();
  Reflect.deleteProperty(older.host, "readCheckProgress");
  assert.equal(await stoppedCard(older), unread);
});

test("HEY-548: the steps of a check are read only when it is over its limit", async () => {
  const board = world({ past: PAST.map((ms) => ms * 3) });
  await board.watch(17, runningUi(1, START));
  assert.deepEqual(board.host.calls.filter((call) => call.startsWith("readCheckProgress")), []);
  await board.watch(2, runningUi(1, START));
  assert.deepEqual(board.host.calls.filter((call) => call.startsWith("readCheckProgress")), [`readCheckProgress ${jobAt(1)}`]);
});

/** The seconds `host-tests (shipping)` took in the 20 newest successful `ci` runs before #3075's two stops, newest first. */
/** How far into each of the two attempts the last step finished: 14:47:36 to 14:48:14, and 15:02:16 to 15:03:09. */
const ATTEMPT_LAST_STEP_SECONDS = [38, 53];

/** The seconds `host-tests (shipping)` took in the 20 newest successful `ci` runs before #3075's two stops, newest first. */
const SHIPPING_SECONDS = [3, 3, 7, 5, 3, 17, 619, 255, 259, 4, 3, 4, 4, 3, 16, 24, 5, 3, 18, 3];

/** Watches the check with its last finished step `stepSeconds` in, and finds it left alone at 12 and 12.5 minutes and stopped at 16. */
async function assertStoppedOnlyWhenLate(stepSeconds: number): Promise<void> {
  const healthy = await shipping(stepSeconds, [12, 12.5]);
  assert.deepEqual(healthy.checks.cancels, []);
  const late = await shipping(stepSeconds, [16]);
  assert.deepEqual(late.checks.cancels, [[jobAt(1)]]);
}

/** One watch of `host-tests (shipping)` at each of `minutes` after it began, its last finished step `stepSeconds` after that, on a board with its recorded durations. */
async function shipping(stepSeconds: number, minutes: readonly number[]): Promise<World> {
  const board = world({ past: SHIPPING_SECONDS.map((seconds) => seconds * 1000) });
  board.checks.checkProgress.set(jobAt(1), { finishedAt: START + stepSeconds * 1000, step: "The host tests the change reaches, then what they left behind" });
  let at = 0;
  for (const minute of minutes) {
    await board.watch(minute - at, { ...runningUi(1, START), running: [{ name: "host-tests (shipping)", startedAt: START, detailsUrl: jobAt(1) }] });
    at = minute;
  }
  return board;
}

test("HEY-548: #3075's `host-tests (shipping)` is left alone at 12 and 12.5 minutes in both attempts, and stopped at 16", async () => {
  for (const stepSeconds of ATTEMPT_LAST_STEP_SECONDS) await assertStoppedOnlyWhenLate(stepSeconds);
});

test("HEY-548: two checks of one name that both run long and make progress have their past durations read once each", async () => {
  const board = world({ past: PAST });
  const other = `https://github.com/${REPOSITORY}/actions/runs/77/job/1`;
  board.checks.usualDurations.set(other, PAST);
  const both = { ...NOTHING_ON_HEAD, running: [jobAt(1), other].map((detailsUrl) => ({ name: "ui", startedAt: START, detailsUrl })) };
  for (const detailsUrl of [jobAt(1), other]) board.checks.checkProgress.set(detailsUrl, { finishedAt: START + 14 * MINUTE, step: null });
  await board.watch(14, both);
  await board.watch(1, both);
  assert.equal(board.host.calls.filter((call) => call.startsWith("readUsualDurations")).length, 2);
});
