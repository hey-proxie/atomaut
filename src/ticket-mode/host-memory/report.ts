// @ts-check
/**
 * The watchdog's say on the host's pressure (HEY-141, HEY-143), from its own sample, so a board whose loop is held is still reported. A host under pressure is logged on every run, and one line once it is calm again: a
 * marker file beside the watchdog's record says that pressure was seen, since each run of the watchdog is a process of its own, and the record is left as it is. It never kills or restarts anything for memory.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { attempt, attemptAsync, messageOf } from "../../lib/attempt.ts";
import { type HostSample, runUsage, type Sample } from "../host-pressure/sample.ts";
import { type PressureState, pressureState } from "../host-pressure/state.ts";
import { amountWords, gbWords, runLabel } from "./words.ts";

/** What the report reads and writes: the sample (none when absent), the watchdog's record, which the marker lies beside, and its log. */
export type PressureReport = Readonly<{ sample?: () => Promise<Sample>; recordPath: string; log: (line: string) => void }>;

/** The marker that the host was under pressure, beside the record at `recordPath`. PURE. */
export const pressureMarkerPath = (recordPath: string): string => join(dirname(recordPath), "watchdog-memory-high");

/** Say what the host is when it is under pressure, or has just stopped being: `report` gives the sample, the marker's place and the log. A host that cannot be read says nothing: `board_status` says why. Never throws. */
export async function reportPressure(report: PressureReport): Promise<void> {
  const sample = await readOf(report);
  if (sample === null) return;
  const marker = pressureMarkerPath(report.recordPath);
  const state = pressureState(sample, null);
  if (state.state === "pressure") return sayPressed(report, { sample, state }, marker);
  if (state.state === "calm" && existsSync(marker)) sayCalm(report, marker);
}

/** The host as `sample` reads it, or null when there is no reading to make, or it could not be made. */
async function readOf({ sample }: Pick<PressureReport, "sample">): Promise<HostSample | null> {
  if (sample === undefined) return null;
  const read = await attemptAsync(sample);
  return read.ok && !("unavailable" in read.value) ? read.value : null;
}

/** Log through `log` the figures of the host of `sample`, which `state` says is under pressure, with its largest run, and leave the `marker`. */
function sayPressed({ log }: Pick<PressureReport, "log">, { sample, state }: Readonly<{ sample: HostSample; state: PressureState }>, marker: string): void {
  const top = runUsage(sample.scopes)[0];
  const largest = top === undefined ? "" : `; largest run ${runLabel(top)} (${gbWords(top.bytes)})`;
  log(`watchdog: the host is under pressure (${state.why}); ${amountWords(sample)}${largest}`);
  marked(log, () => {
    mkdirSync(dirname(marker), { recursive: true });
    writeFileSync(marker, "");
  });
}

/** Log through `log` that the host is calm again, and take the `marker` away. */
function sayCalm({ log }: Pick<PressureReport, "log">, marker: string): void {
  log("watchdog: the host is calm again");
  marked(log, () => rmSync(marker, { force: true }));
}

/** Run `write` on the marker; one that is refused is said through `log`, and the watchdog's own work goes on. */
function marked(log: (line: string) => void, write: () => void): void {
  const written = attempt(write);
  if (!written.ok) log(`ERROR watchdog: its pressure marker could not be written: ${messageOf(written.error).split("\n")[0]}`);
}
