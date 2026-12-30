/** HEY-575: the time a run gives way does not count against its time limit */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { MadeUpTimer } from "./run-clock.test.types.ts";
import { runClock } from "./run-clock.ts";

/** A clock over a time the test moves, with the one timer that is armed. */
function madeUp() {
  const world = { time: 1000, timer: null as null | MadeUpTimer };
  const clock = runClock(() => world.time, (ms, end) => {
    world.timer = { ms, end };
    return () => void (world.timer = null);
  });
  const armed = () => present(world.timer, "the timer armed");
  return { world, clock, armed };
}

test("HEY-575: time that is stopped does not count", () => {
  const { world, clock } = madeUp();
  clock.stop();
  world.time += 500;
  assert.equal(clock.now(), 1000);
  clock.stop();
  clock.go();
  clock.go();
  world.time += 10;
  assert.equal(clock.now(), 1010);
});

test("HEY-575: the end comes later by the time the clock was stopped", () => {
  const { world, clock, armed } = madeUp();
  const signal = clock.signalAt(4000);
  assert.equal(world.timer?.ms, 3000);
  world.time += 1000;
  clock.stop();
  assert.equal(world.timer, null, "no end while the clock stands");
  world.time += 60_000;
  clock.go();
  assert.equal(armed().ms, 2000);
  assert.equal(signal.aborted, false);
  armed().end();
  assert.equal(signal.aborted, true);
  world.timer = null;
  clock.stop();
  clock.go();
  assert.equal(world.timer, null, "a signal that aborted is not armed again");
});

test("HEY-575: a signal asked of a stopped clock is timed once it goes on", () => {
  const { world, clock, armed } = madeUp();
  clock.stop();
  clock.signalAt(1500);
  assert.equal(world.timer, null);
  clock.go();
  assert.equal(armed().ms, 500);
});

test("HEY-575: by the machine's clock and timer a signal aborts at its deadline", async () => {
  const signal = runClock().signalAt(Date.now() + 20);
  await new Promise((done) => setTimeout(done, 200));
  assert.equal(signal.aborted, true);
});
