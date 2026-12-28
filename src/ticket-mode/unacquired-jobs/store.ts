/**
 * What the board keeps of each run it holds for a machine (HEY-394): `unacquired-jobs.json` in the board's state directory, by `owner/repo#runId`, so that a restart does not start the count again. Written whole beside the old file,
 * then renamed over it, and each change is one synchronous step.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { UnacquiredRecord, UnacquiredRecords } from "./store.types.ts";

/** The file's name in the board's state directory. */
export const UNACQUIRED_FILE = "unacquired-jobs.json";

export const recordKey = (repository: string, runId: number): string => `${repository}#${runId}`;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isRecord = (value: unknown): value is UnacquiredRecord => isObject(value) && typeof value.repository === "string" && typeof value.runId === "number" && typeof value.tries === "number"
  && Array.isArray(value.jobs) && Array.isArray(value.hidden);

/** Put `record` under `key` in `stateDirectory`, or forget the key when there is none; written only when it changes something. */
export function keepUnacquired(stateDirectory: string, key: string, record: UnacquiredRecord | undefined): void {
  const before = loadUnacquired(stateDirectory);
  if (JSON.stringify(before[key]) === JSON.stringify(record)) return;
  const after = Object.fromEntries(Object.entries({ ...before, [key]: record }).filter(([, each]) => each !== undefined));
  const path = join(stateDirectory, UNACQUIRED_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.next`, `${JSON.stringify(after, null, 2)}\n`);
  renameSync(`${path}.next`, path);
}
/** The records in `stateDirectory`; none when there is no file. A file that cannot be read THROWS: read as empty, the count would start again. */
export function loadUnacquired(stateDirectory: string): UnacquiredRecords {
  const path = join(stateDirectory, UNACQUIRED_FILE);
  if (!existsSync(path)) return {};
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isObject(parsed) || !Object.values(parsed).every(isRecord)) throw new Error(`${path} is not a record of the jobs no runner took`);
  return parsed as UnacquiredRecords;
}
