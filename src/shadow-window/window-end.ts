/**
 * The window's length and its end: how many ticks it runs, the wall-clock stop, which stop has fired, and how the timer is stopped and the marker removed.
 */
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { assertServiceManagerAllowed } from "../plugins/service-manager-under-tests.ts";
import { SHADOW_WINDOW_MARKER } from "../readings/shadow-reads.ts";

/** The live tick's cadence. A tick id is its UTC milliseconds, so ticks are counted by it. */
export const TICK_INTERVAL_MS = 120_000;

/** 1,440 ticks, which is 48 hours at the live two-minute tick. */
export const WINDOW_TICKS = 1440;

const HOUR_MS = 3_600_000;

/** The wall-clock stop, whichever comes first: T0 plus 52 hours, four more than the 1,440 ticks need, so a few missed ticks do not end it early. */
export const HARD_STOP_HOURS = 52;

export const HARD_STOP_MS = HARD_STOP_HOURS * HOUR_MS;

/**
 * WHETHER THE WINDOW HAS ENDED and which stop fired: `count` at 1,440 recorded ticks, `wall-clock` at T0 plus 52 hours. `null` while it runs.
 * @param facts the window's counts and clock
 * @param facts.ticks the ticks recorded so far
 * @param facts.t0Ms the window's T0 in UTC milliseconds
 * @param facts.now the time to check the window against
 * @returns "count", "wall-clock", or null while it runs
 */
export function stopReason({ ticks, t0Ms, now }: { ticks: number; t0Ms: number; now: Date; }): "count" | "wall-clock" | null {
  if (ticks >= WINDOW_TICKS) return "count";
  return now.getTime() >= t0Ms + HARD_STOP_MS ? "wall-clock" : null;
}

/**
 * Stop `unit` and keep it stopped: the same command any session may run to stop the window.
 * @param unit the systemd unit to stop
 */
export function disableTimerNow(unit: string) {
  assertServiceManagerAllowed("/usr/bin/systemctl", ["--user", "disable", "--now", unit]);
  execFileSync("/usr/bin/systemctl", ["--user", "disable", "--now", unit], { stdio: ["ignore", "inherit", "inherit"] });
}

/**
 * THE TIMER FIRST, THEN THE MARKER: a failed `disable` leaves the marker and a stop row, which the next invocation reads as `ENDED` and retries,
 * where the other order would leave an enabled timer on a window nothing could find open. Removing the marker is what turns the live gate's tap off.
 * @param given the window's directory, timer and timer stop
 * @param given.liveDir the live state directory
 * @param given.timerUnit the systemd unit to disable
 * @param given.disableTimer how the timer is stopped
 */
export function endWindow({ liveDir, timerUnit, disableTimer }: { liveDir: string; timerUnit: string; disableTimer: (unit: string) => void; }) {
  disableTimer(timerUnit);
  rmSync(join(liveDir, SHADOW_WINDOW_MARKER), { force: true });
}
