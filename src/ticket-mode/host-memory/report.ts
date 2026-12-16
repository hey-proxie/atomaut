// @ts-check
/**
 * The watchdog's say on memory (HEY-141), from its own reading, so a board whose loop is held is still reported. At or past 85% used it logs a line on every run, and one line once memory is under 80% again: a marker
 * file beside the watchdog's record says that the line was passed, since each run of the watchdog is a process of its own, and the record is left as it is. It never kills or restarts anything for memory.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { attempt, attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { MemoryReading } from "./reading.ts";
import { amountWords, gbWords, keepsHold, percentWords, runLabel, startsHold, usedPercent } from "./words.ts";

/** A reading that has figures. */
type Figures = Exclude<MemoryReading, Readonly<{ unavailable: string }>>;

/** What the report reads and writes: the reading (none when absent), the watchdog's record, which the marker lies beside, and its log. */
export type MemoryReport = Readonly<{ memory?: () => Promise<MemoryReading>; recordPath: string; log: (line: string) => void }>;

/** The marker that memory was at or past the line, beside the record at `recordPath`. PURE. */
export const memoryMarkerPath = (recordPath: string): string => join(dirname(recordPath), "watchdog-memory-high");

/** Say what the host's memory is when it is short, or has just stopped being: `report` gives the reading, the marker's place and the log. A reading that cannot be made says nothing: `board_status` says why. Never throws. */
export async function reportMemory(report: MemoryReport): Promise<void> {
  const reading = await figuresOf(report);
  if (reading === null) return;
  const marker = memoryMarkerPath(report.recordPath);
  const wasShort = existsSync(marker);
  const stands = wasShort ? keepsHold : startsHold;
  if (stands(usedPercent(reading))) return sayShort(report, reading, marker);
  if (wasShort) sayBack(report, reading, marker);
}

/** The figures of the reading of `memory`, or null when there is none to make, or it could not be made. */
async function figuresOf({ memory }: Pick<MemoryReport, "memory">): Promise<Figures | null> {
  if (memory === undefined) return null;
  const read = await attemptAsync(memory);
  return read.ok && !("unavailable" in read.value) ? read.value : null;
}

/** Log the figures of `reading` and the largest run through `log`, and leave the `marker`. */
function sayShort({ log }: Pick<MemoryReport, "log">, reading: Figures, marker: string): void {
  const top = reading.runs[0];
  const largest = top === undefined ? "" : `; largest run ${runLabel(top)} (${gbWords(top.bytes)})`;
  log(`watchdog: memory ${percentWords(reading)} used ${amountWords(reading)}${largest}`);
  marked(log, () => {
    mkdirSync(dirname(marker), { recursive: true });
    writeFileSync(marker, "");
  });
}

/** Log through `log` that memory, as `reading` has it, is back under the line, and take the `marker` away. */
function sayBack({ log }: Pick<MemoryReport, "log">, reading: Figures, marker: string): void {
  log(`watchdog: memory back to ${percentWords(reading)} used`);
  marked(log, () => rmSync(marker, { force: true }));
}

/** Run `write` on the marker; one that is refused is said through `log`, and the watchdog's own work goes on. */
function marked(log: (line: string) => void, write: () => void): void {
  const written = attempt(write);
  if (!written.ok) log(`ERROR watchdog: its memory marker could not be written: ${messageOf(written.error).split("\n")[0]}`);
}
