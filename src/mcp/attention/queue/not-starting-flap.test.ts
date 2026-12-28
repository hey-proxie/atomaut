/** HEY-271: a stall in starting where a run is startable only now and then is listed once runs could start for 20 minutes in all */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { FillLog } from "../../../ticket-mode/instance-health/fill-log.ts";
import { noStartForMs } from "../../../ticket-mode/instance-health/no-start.ts";
import { healthOf, HOUR, MINUTE, NOW, queueOf } from "../../board/board-cases.test.support.ts";
import type { HealthRead } from "../../board/board-reads.types.ts";
import { attentionItems } from "../../needs-attention.ts";
import type { Runs } from "./not-starting-flap.types.ts";

const FLAPPING: Runs = { sinceLastStartMs: 10 * HOUR, startable: 1, freeSlots: 1, startableForMs: 30_000, startableInAllMs: 24 * MINUTE };

const REASON = "1 queued run could start and 1 slot is free, but no run has started, although runs could for 24 min in all";
const ACT = "no board action: the watchdog restarts a board only for a run that stays startable for 10 min; board_status says what holds each queued run";

const restartedAgo = (health: HealthRead, ago: number): HealthRead => ({ ...health, watchdog: { ...present(health.watchdog, "the watchdog record of the board health"), last: { reason: "no-start", at: NOW - ago } as never } });

const notStarting = (health: HealthRead) => attentionItems({ asks: [], queue: queueOf([]), health }, NOW).filter(({ kind }) => kind === "not-starting");

const said = (health: HealthRead) => notStarting(health).map(({ reason, act }) => ({ reason, act }));

test("a no-start restart 21 min ago and 24 min startable in all is one not-starting item", () => {
  const flapping = restartedAgo(healthOf(FLAPPING), 21 * MINUTE);
  assert.deepEqual(said(flapping), [{ reason: REASON, act: ACT }]);
});

test("with no restart on record, 24 min startable in all is the same item", () => {
  assert.deepEqual(said(healthOf(FLAPPING)), [{ reason: REASON, act: ACT }]);
});

test("the act says why the board holds where the last pass gave a reason", () => {
  const health = healthOf(FLAPPING);
  const figures = { ...present(health.figures, "the figures of the board health"), fill: { ...present(health.figures, "the figures of the board health").fill, lastEarlyReturn: { reason: "tracker unreachable", agoMs: 1000 } } };
  assert.equal(notStarting({ ...health, figures })[0]?.act, `${ACT}; it holds because tracker unreachable`);
});

test("HEY-259: a run startable for seconds after an old restart is not listed", () => {
  const startable = healthOf({ ...FLAPPING, startableInAllMs: 30_000 });
  assert.deepEqual(said(restartedAgo(startable, 9 * HOUR)), []);
});

for (const [name, runs] of [
  ["exactly 20 min startable in all", { startableInAllMs: 20 * MINUTE }],
  ["an instance that serves no total", { startableInAllMs: undefined }],
  ["nothing startable now", { startable: 0 }],
  ["no free slot", { freeSlots: 0 }],
  ["a start 3 min ago", { sinceLastStartMs: 3 * MINUTE }],
] as const) {
  test(`no item with ${name}`, () => {
    assert.deepEqual(said(healthOf({ ...FLAPPING, ...runs })), []);
  });
}

test("a no-start restart 4 min ago keeps the restart rule's words", () => {
  const quiet = restartedAgo(healthOf(FLAPPING), 4 * MINUTE);
  assert.deepEqual(said(quiet), [{ reason: "1 queued run could start and 1 slot is free, but no run has started for 600 min", act: "no board action: the watchdog restarts a board that starts nothing" }]);
});

/** Feed `log` the reading of a flapping board at `minute`: whether the item is listed, and what the watchdog counts. Null while nothing is startable. */
function feedReading(log: FillLog, minute: number) {
  const now = minute * MINUTE;
  log.startable(minute % 6 === 5 ? 0 : 1, now);
  const { startableSince } = log.read();
  if (startableSince === null) return null;
  const health = healthOf({ ...FLAPPING, startableForMs: now - startableSince, startableInAllMs: log.startableInAllMs(now) });
  return { minute, listed: notStarting(health).length > 0, countedMs: present(noStartForMs(present(health.figures, "the figures of the board health").runs), "the no-start time counted from the run figures") };
}

test("stretches of 5 min startable and 1 min not list the item once they pass 20 min, while the watchdog's count never reaches 10", () => {
  const log = new FillLog();
  const readings = Array.from({ length: 30 }, (_, minute) => feedReading(log, minute)).filter((reading) => reading !== null);
  assert.equal(readings.find(({ listed }) => listed)?.minute, 25, "four stretches of 5 min and 1 min of the fifth");
  assert.ok(Math.max(...readings.map(({ countedMs }) => countedMs)) < 10 * MINUTE);
});
