/**
 * What `report` says: who held the slots lately, from the logs in the slot directory, and which runs hold none now.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { SlotReportOptions } from "../suite-slot-hold.types.ts";
import { runsOutsideSlot } from "../suite-slot-record.ts";
import { IDLE_ENDS_LOG, NAMED_RUN, OVERRUNS_LOG, RUNS_LOG, WAITS_LOG } from "../suite-slot-record/slot-folder.ts";
import { span } from "../suite-slot-wait-report.ts";
import { oneLine } from "../suite-slots-program.ts";

const MS_PER_HOUR = 3_600_000;
const DEFAULT_REPORT_HOURS = 24;

/**
 * The hours `report` was asked for by its arguments, or null for arguments it does not know.
 * @param arguments_ the arguments after `report`
 */
export function reportHours(arguments_: string[]): number | null {
  if (arguments_.length === 0) return DEFAULT_REPORT_HOURS;
  const [flag, value, ...more] = arguments_;
  const isKnown = flag === "--hours" && more.length === 0;
  return isKnown && Number(value) > 0 ? Number(value) : null;
}

/** What the last `hours` show of the slots in `directory`, from what each run recorded when it took one, and the test runs and typechecks that hold none now. */
export function slotReport({ dir: directory, hours }: SlotReportOptions): string {
  const since = Date.now() - hours * MS_PER_HOUR;
  const outsideNow = runsOutsideSlot().map((run) => `outside a slot: pid ${run.pid}, nice ${run.nice}, \`${oneLine(run.command)}\``);
  const recorded = [...runLines(recordsSince(directory, RUNS_LOG, since)), waitLine(recordsSince(directory, WAITS_LOG, since)), ...overrunLines(recordsSince(directory, OVERRUNS_LOG, since)), ...idleLines(recordsSince(directory, IDLE_ENDS_LOG, since))];
  return [`suite slots in ${directory}, the last ${hours} h`, ...recorded, ...outsideNow, ""].join("\n");
}

/** The lines about the `records` of `runs.log`. */
function runLines(records: string[][]): string[] {
  const counts = records.map((fields) => ({ held: Number(fields[3]), all: Number(fields[3]) + Number(fields[4]) }));
  return [
    `slotted runs: ${counts.length}`,
    `most slots held at one moment: ${Math.max(0, ...counts.map(({ held }) => held))}`,
    `most suites at one moment, with those outside a slot: ${Math.max(0, ...counts.map(({ all }) => all))} (read at each slotted run's start)`,
  ];
}

/** The line about the `records` of `waits.log`. */
function waitLine(records: string[][]): string {
  const waits = records.map((fields) => Number(fields[3]));
  const longest = waits.length === 0 ? "" : `, the longest ${span(Math.max(...waits))}`;
  return `runs that waited: ${waits.length}${longest}`;
}

/** How the `slot` column of an ended run reads. */
const slotWords = (slot: string): string => (slot === NAMED_RUN ? "no slot (named files)" : `slot ${slot}`);

/** The lines about the `records` of `overruns.log`: how many runs were ended, and each. */
function overrunLines(records: string[][]): string[] {
  const each = records.map((fields) => `ended at the ceiling: ${fields[0]}, pid ${fields[1]}, ${slotWords(fields[3])}, \`${fields[4]}\``);
  return [`runs ended at the ceiling: ${records.length}`, ...each];
}

/** The lines about the `records` of `idle-ends.log`: how many runs were ended for doing nothing, and each. */
function idleLines(records: string[][]): string[] {
  const each = records.map((fields) => `ended idle: ${fields[0]}, pid ${fields[1]}, ${slotWords(fields[3])}, \`${fields[4]}\``);
  return [`runs ended idle: ${records.length}`, ...each];
}

/** The tab-separated lines of the log `name` in `directory` whose time, the first field, is at or after `since`. */
function recordsSince(directory: string, name: string, since: number): string[][] {
  const lines = logText(join(directory, name)).split("\n").filter(Boolean);
  return lines.map((line) => line.split("\t")).filter(([at]) => Date.parse(at) >= since);
}

/** The log at `path`, empty when nothing has been written to it. */
function logText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return "";
  }
}
