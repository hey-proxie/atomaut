/**
 * The tick's cost line: what one tick cost, appended to the cost file, and the slow-tick record that reads it back.
 */
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { dirname, join } from "node:path";
import { largestSpans, readCensus, readGateSpans, summariseCensus } from "../lib/test-runs/spawn-census.ts";
import { clearOwnMarker, recordSlowTick, slowThresholdSeconds, tickRecordPath, TICK_COST_FILE } from "../ticks/work-tick-health.ts";
import { readUnitFacts } from "./unit-facts.ts";
import { tickRecordIo } from "./tick-record-io.ts";
import type { Run } from "./tick-run.types.ts";

/**
 * The file is cut to its newest half past this size, so the half must hold a day of ticks for the tick-wall readback (a11ign/agent-org#1210) to read
 * 24 hours. That reading had 410 ticks in 15.7 h, about 26 an hour and about 2.5 KiB each: a day is about 1.6 MiB, which the half of the old 2 MiB cap
 * (1 MiB) could not hold. At 4 MiB the half is 2 MiB, about 800 ticks and 30 hours at that rate.
 */
export const TICK_COST_BYTES = 4 * 1024 * 1024;

/**
 * Said on stderr and never thrown, like the completion record below: a tick that did its work must not become a failure because the file that
 * reports on its cost could not be written. The census file is removed either way. Returns the line, which is what "was this tick slow" reads, or
 * `null` when it could not be made: a tick whose cost cannot be read is not reported slow on a guess.
 * @param exit the exit code the tick ends with
 * @param run the tick's run
 * @returns the cost line, or null when it could not be made
 */
export function recordCost(exit: number, run: Run): ReturnType<typeof tickCostLine> | null {
  try {
    return appendTickCostLine(exit, run);
  } catch (error) {
    process.stderr.write(`TICK COST NOT RECORDED at ${run.costPath}: ${String((error as any)?.message ?? error)}.\n`);
    return null;
  } finally {
    rmSync(run.censusPath, { force: true });
    rmSync(run.gateSpansPath, { force: true });
  }
}

function appendTickCostLine(exit: number, run: Run) {
  const line = tickCostLine(exit, run);
  appendTickCost(run.costPath, line);
  return line;
}

/**
 * Appends one line, and cuts the file to its newest half past {@link TICK_COST_BYTES}, from a whole line (the cut lands mid-line, so the first
 * partial line is dropped) and by rename, so a reader never sees half a file.
 * @param path the cost file
 * @param line the record to append, written as one JSON line
 */
export function appendTickCost(path: string, line: object) {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(line)}\n`);
  if (statSync(path).size <= TICK_COST_BYTES) return;
  const text = readFileSync(path, "utf8");
  const newest = text.slice(-TICK_COST_BYTES / 2);
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, newest.slice(newest.indexOf("\n") + 1));
  renameSync(temporary, path);
}

/**
 * The line, as the tick stands when it is about to exit. The wall is read BEFORE systemd is asked anything, so asking is not charged to the tick.
 * @param exit the exit code the tick ends with
 * @param run the tick's run
 */
function tickCostLine(exit: number, run: Run) {
  const reading = run.meter.reading();
  const { commands, ghRepos, subcommands, phaseCalls, slowest, hottest } = summariseCensus(readCensus(run.censusPath));
  const gateSpans = gateSpansOf(readGateSpans(run.gateSpansPath), run.gateKilled ? reading.phases.gate?.wallMs : undefined);
  return { v: 1, at: Date.now(), exit, load1: loadavg()[0], ...reading, ...readUnitFacts(), wakes: run.wakes, spawns: commands, ghRepos, subcommands, phaseCalls, slowest, hottest, gateSpans };
}

/**
 * THE GATE'S FIVE LARGEST SPANS for the cost line (agent-org#1050), or `null` when the gate reported none: `[]` would say the gate was free. A gate
 * killed at its budget never ended the span it was in, which is the largest on the tick that matters, so its wall (the gate phase's, `killedWallMs`)
 * beyond the spans that did end is added as one span named for the last step that finished, with no CPU or `gh` count (unread, not zero).
 * @param spans @param {number | undefined} killedWallMs set only for a gate the tick killed
 */
export function gateSpansOf(spans: import("../lib/test-runs/spawn-census.types.ts").GateSpan[] | null, killedWallMs?: number) {
  if (spans === null) return null;
  const lastSpan = spans.at(-1);
  const unfinished = killedWallMs === undefined || lastSpan === undefined ? [] : [{ name: `unfinished after ${lastSpan.name}`, wallMs: Math.max(0, Math.round(killedWallMs - spans.reduce((sum, span) => sum + span.wallMs, 0))), cpuMs: null, ghCalls: null }];
  return largestSpans([...spans, ...unfinished]);
}

/**
 * AT THE END, after the cost line, which is what it reads. The marker is cleared FIRST: a tick killed while it reports must not be reported again as
 * killed by the next one, and one report per tick is the row's own rule. A SLOW tick is RECORDED on the standing row and wakes nobody (agent-org#1208); the
 * same call retries a record an earlier tick could not write. It never throws, and the file's own `recordSlowTick` says what was refused.
 * @param line the tick's cost line, or null when it could not be made
 * @param run the tick's run
 */
export function reportIfSlow(line: ReturnType<typeof tickCostLine> | null, run: Run) {
  clearOwnMarker(run.markerPath, process.pid);
  recordSlowTick({ line, costText: readCostText(run.costPath), now: Date.now(), thresholdSeconds: slowThresholdSeconds(), costPath: run.costPath,
    statePath: tickRecordPath(run.markerPath), io: () => tickRecordIo(tickRecordPath(run.markerPath)) });
}

/**
 * The cost file as text, or `""` when it cannot be read: the record then rests on this tick's own line, and says so by counting one tick.
 * @param path the cost file
 */
function readCostText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/** @param ledgerPath @returns {string} */
export function tickCostPath(ledgerPath: string): string {
  return join(dirname(ledgerPath), TICK_COST_FILE);
}
