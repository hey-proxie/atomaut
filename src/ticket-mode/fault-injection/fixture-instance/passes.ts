// @ts-check
/** module: one pass of the fixture's board: the clock advanced, the tick, and the server's sweeps that are due */
import { FEEDBACK_MS, TRACKER_MS } from "../../server.ts";
import type { BoardParts, Clock, FixturePass, PassParts, PoolAccessor, SweepWhenDue } from "../fixture-instance.types.ts";

export function passOf({ advance, instances, sweepWhenDue, pulls }: PassParts): FixturePass {
  return async (ms = 0): Promise<void> => {
    advance(ms);
    await settlePass({ instances, sweepWhenDue });
    pulls.step();
  };
}

async function settlePass({ instances, sweepWhenDue }: BoardParts): Promise<void> {
  const life = instances.life();
  try {
    await tickAndSweep({ instances, sweepWhenDue });
  } catch (error) {
    if (life.alive) throw error;
  }
}

async function tickAndSweep({ instances, sweepWhenDue }: BoardParts): Promise<void> {
  await instances.pool().tick();
  await instances.pool().startReadsSettled();
  await sweepWhenDue();
}

/**
 * The server's sweeps that are due at the clock's time, on the pool `pool()` answers: the tracker's read every `TRACKER_MS`, and the watch of the finished runs' pull requests every `FEEDBACK_MS`, with the sweep it starts.
 * @param clock the fixture's clock, which says when each sweep is due
 * @param pool the running instance's pool, read when a sweep runs
 */
export function sweepsOf(clock: Clock, pool: PoolAccessor): SweepWhenDue {
  const trackerDue = everyWhenDue(clock, TRACKER_MS, () => pool().refreshTracker());
  const feedbackDue = everyWhenDue(clock, FEEDBACK_MS, () => watchFeedbackOf(pool));
  return async () => {
    await trackerDue();
    await feedbackDue();
  };
}

function everyWhenDue(clock: Clock, every: number, run: SweepWhenDue): SweepWhenDue {
  let last = clock.now;
  return async () => {
    if (!(clock.now - last >= every)) {
      return;
    }

    last = clock.now;
    await run();
  };
}

async function watchFeedbackOf(pool: PoolAccessor): Promise<void> {
  await pool().watchFeedback();
  await pool().keptWatchDone();
}
