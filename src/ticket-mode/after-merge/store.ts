// @ts-check
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { loopMinutesPath, parseMinutes } from "../instance-health/loop-minutes.ts";
import { parseDraws } from "../page-reports/page-draws.ts";
import { pageDrawsPath } from "../page-reports/page-draws-file.ts";
import { type ChecksFile, emptyChecks } from "./checks.ts";
import { followUpRead, followUpWritten } from "./follow-up.ts";
import type { LoopReadings } from "./observe/loop-hour.types.ts";
import type { ChangedFile, ChecksChange, RecordChange, UnknownCheckShape, UnknownChecksShape } from "./store.types.ts";

/** The file the checks are kept in: beside the queue, in the board's tickets directory. */
export const AFTER_MERGE_CHECKS_FILE = "after-merge-checks.json";

/**
 * Where the board of `stateDirectory` keeps its After-merge checks.
 * @param stateDirectory the board's state folder
 */
export const afterMergeChecksPath = (stateDirectory: string): string => join(stateDirectory, "tickets", AFTER_MERGE_CHECKS_FILE);

const STATES: ReadonlySet<unknown> = new Set(["open", "passed", "failed", "superseded"]);

/**
 * What the `loop-hour` verdict of the instance in `stateDirectory` is worked out from (HEY-42). A file that is not there holds nothing; one that cannot be read THROWS.
 * @param stateDirectory the instance's state folder
 */
export function loadLoopReadings(stateDirectory: string): LoopReadings {
  return { minutes: parseMinutes(textOf(loopMinutesPath(stateDirectory))), draws: parseDraws(textOf(pageDrawsPath(stateDirectory))) };
}

/** What the file at `path` holds, or nothing when there is none. */
const textOf = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "");

/**
 * Read the file, change it, and write it back when the change gave a new file: synchronous, so no other change can land between the read and the write. The board's routes and the pool's sweep both change the file, in one process. Returns the file as it now is.
 * @param path the checks file
 * @param change the change: it is given the file as it is and returns the file as it should be, or the same file when nothing changes
 */
export function changeChecks(path: string, change: ChecksChange): ChecksFile {
  const before = loadChecks(path);
  const after = change(before);
  if (after !== before) saveChecks(path, after);
  return after;
}

/**
 * Replace the file whole: write beside it, then rename over it.
 * @param path the checks file
 * @param file the checks to write
 */
export function saveChecks(path: string, file: ChecksFile): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.next`;
  writeFileSync(next, `${JSON.stringify(eachCheck(file, followUpWritten), null, 2)}\n`);
  renameSync(next, path);
}

/**
 * The checks on disk, or none when there is no file. A file that cannot be read THROWS: read as empty, it would be written over, and every result in it lost.
 * @param path the checks file
 */
export function loadChecks(path: string): ChecksFile {
  if (!existsSync(path)) return emptyChecks();
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isChecksFile(parsed)) throw new Error(`${path} is not an After-merge check record`);
  return eachCheck(parsed, followUpRead);
}

/** `file` with `change` made of each of its checks. PURE. */
const eachCheck = <Changed>(file: ChecksFile, change: RecordChange<Changed>): ChangedFile<Changed> =>
  ({ ...file, checks: Object.fromEntries(Object.entries(file.checks).map(([id, check]) => [id, change(check)])) });

/** Whether `value` is what {@link saveChecks} writes: `checks` maps ids to records with a known state. */
function isChecksFile(value: unknown): value is ChecksFile {
  if (typeof value !== "object" || value === null) return false;
  const { checks } = value as UnknownChecksShape;
  if (typeof checks !== "object" || checks === null || Array.isArray(checks)) return false;
  return Object.values(checks).every((check) => typeof check === "object" && check !== null && STATES.has((check as UnknownCheckShape).state));
}
