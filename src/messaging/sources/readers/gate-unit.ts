/** The work-tick unit: whether systemd calls it failed, when it last ran, and when a tick last completed. */
import { readCompletion } from "../../../lib/state-files/tick-completion.ts";
import type { GateUnitReading } from "../incidents/gate-crash.types.ts";
import type { CompletionOption, GateUnitOptions, TickReading } from "./gate-unit.types.ts";

const MS_PER_SECOND = 1000;
export const SYSTEMD_PROPERTIES = "ActiveState,StateChangeTimestamp,InactiveEnterTimestamp";

/**
 * When the gate last COMPLETED a tick (the tick's own record, not the unit's timestamp: a tick that died at import moves that as surely as a good one). Absent or
 * unreadable THROWS, as `readCompletion` does.
 * @param options where the record is
 * @param options.recordPath the completion record `work-tick.ts` writes
 */
export function readLastTick({ recordPath }: CompletionOption): TickReading {
  return { at: readCompletion(recordPath).at };
}

/**
 * The work-tick unit: `failed` is systemd's own state and `failedAt` when it entered it; `lastRunAt` is when the unit last RAN (systemd's
 * `InactiveEnterTimestamp`, which a tick that died moves exactly as a good one); `lastRecordAt` is when a tick last COMPLETED,
 * from the record `work-tick.ts` writes only at the end of `main()`. `lastRunAt` is kept apart so the incident can say the ticks are still starting and not finishing.
 * A record that is absent or unreadable THROWS: no tick known to have completed is not a clean reading. `work-tick.service` declares `SuccessExitStatus=0 1 2`, so a quiet or partial tick is not a failure and `failed`
 * means the gate really crashed (exit 70).
 * @param options the unit and how it is read
 * @param options.unit the work-tick unit's name, or undefined when the project declares none
 * @param options.systemctl the systemctl call that reads the unit
 * @param options.recordPath the completion record `work-tick.ts` writes
 */
export async function readGateUnit({ unit, systemctl, recordPath }: GateUnitOptions): Promise<GateUnitReading> {
  if (unit === undefined) throw new TypeError("the work-tick unit's name is not known (no `units.prefix` in the project declaration)");
  const text = await systemctl(["--user", "show", unit, "--timestamp=unix", "-p", SYSTEMD_PROPERTIES]);
  const properties = parseProperties(text);
  if (properties.ActiveState === undefined) throw new TypeError(`systemctl show ${unit} printed no ActiveState`);
  const isFailed = properties.ActiveState === "failed";
  const lastRunAt = unixMilliseconds(properties.InactiveEnterTimestamp, "InactiveEnterTimestamp");
  const lastRecordAt = readCompletion(recordPath).at;
  return isFailed ? { failed: isFailed, failedAt: unixMilliseconds(properties.StateChangeTimestamp, "StateChangeTimestamp"), lastRunAt, lastRecordAt } : { failed: isFailed, lastRunAt, lastRecordAt };
}

/**
 * Reads `systemctl show` output, `Key=value` per line.
 * @param text the `systemctl show` output
 */
function parseProperties(text: string): Record<string, string> {
  return Object.fromEntries(text.split("\n").filter((line) => line.includes("=")).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
}

/**
 * Reads a systemd time printed with `--timestamp=unix`, as `@<seconds>`; empty or `@0` is a time the unit never had.
 * @param text the time as systemd printed it
 * @param field the property's name, for the error
 */
function unixMilliseconds(text: string | undefined, field: string): number {
  const seconds = /^@(\d+)$/.exec(text ?? "")?.[1];
  if (seconds === undefined || Number(seconds) === 0) throw new RangeError(`${field}: systemd has no such time (${JSON.stringify(text)})`);
  return Number(seconds) * MS_PER_SECOND;
}
