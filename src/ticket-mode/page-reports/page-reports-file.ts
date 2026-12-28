// @ts-check
/**
 * The file `ticket:ui` keeps the page reports in (HEY-22), beside `browsers.json` and `last-known/`. The rules of what the file holds are `page-reports.ts`'s (PURE); this module reads and writes it. A write goes
 * to a temporary file that is renamed over the old one, so a reader never sees half a file.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { EMPTY_REPORTS, pageReportsFileOf, withReport } from "./page-reports.ts";
import type { PageReport, PageReportsFile } from "./page-reports.types.ts";

/**
 * Where the reports are kept for the state directory `stateDir`.
 * @param stateDirectory the state directory the reports file is kept in
 */
export const pageReportsPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "page-reports.json");

/**
 * Keep `report` in the file at `path`. A file that cannot be read is replaced: it is evidence the org reads, never an input to anything, and a damaged one must not stop every later report. A report the file
 * already holds changes nothing, and is not written again.
 */
export function savePageReport(path: string, report: PageReport): void {
  const before = heldIn(path);
  const after = withReport(before, report);
  if (after !== before) write(path, after);
}

/** The reports `path` holds, or none when it holds no readable ones. */
function heldIn(path: string): PageReportsFile {
  try {
    return readPageReports(path);
  } catch {
    return EMPTY_REPORTS;
  }
}

/** Write `file` at `path`, by a temporary file renamed over it. */
function write(path: string, file: PageReportsFile): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.${process.pid}.tmp`;
  writeFileSync(next, `${JSON.stringify(file, null, 2)}\n`);
  renameSync(next, path);
}

/** The reports in `path`: none for a missing file. THROWS, saying why, when the file cannot be read or does not hold reports, so a damaged file is never read as no page having reported. */
export function readPageReports(path: string): PageReportsFile {
  return existsSync(path) ? reportsIn(path) : EMPTY_REPORTS;
}

/** The reports the existing file at `path` holds. THROWS when it is not JSON or holds anything that is not a report. */
function reportsIn(path: string): PageReportsFile {
  const file = pageReportsFileOf(jsonAt(path));
  if (typeof file === "string") throw new TypeError(`${path} does not hold page reports: ${file}`);
  return file;
}

/** The JSON the file at `path` holds. THROWS, naming the file, when it cannot be read or parsed. */
function jsonAt(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${path} cannot be read as JSON: ${(error as Error).message}`, { cause: error });
  }
}
