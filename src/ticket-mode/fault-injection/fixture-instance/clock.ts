// @ts-check
/** module: the fixture's clock, which a scenario advances by hand, and the switch that takes its tracker down */
import { createCallLedger } from "../../outside-calls/call-outcomes.ts";
import type { CallLedger } from "../../outside-calls/call-outcomes.types.ts";
import type { FaultSwitch } from "../fault-tracker.types.ts";
import type { Clock } from "../fixture-instance.types.ts";

/** When every scenario's clock starts: a fixed instant, so two runs of a scenario log the same times. */
export const FIXTURE_START = Date.UTC(2026, 10, 1, 9, 0, 0);

export function fixtureClock() {
  const time: Clock = { now: FIXTURE_START };
  const now = () => time.now;
  const calls: CallLedger = createCallLedger(now);
  const advance = (ms: number): void => {
    time.now += ms;
  };
  return { time, now, calls, advance };
}

export function fixtureSwitches() {
  const linearDown: FaultSwitch = { on: false };
  const linearGoesDown = (): void => {
    linearDown.on = true;
  };
  const linearComesBack = (): void => {
    linearDown.on = false;
  };
  return { linearDown, linearGoesDown, linearComesBack };
}
