// @ts-check
/**
 * What the board keeps of each reviewer it watches for a stall (HEY-260), by `url@head`, in `reviewer-stalls.json` of the state directory: written before each action, so a restart of the board neither continues a
 * reviewer twice nor forgets that it did. A file of its own, since a restart of a reviewer erases what the pool remembers of the pull request. It imports nothing of the pool, which reads it.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { attempt } from "../../lib/attempt.ts";
import type { StallRecord, StallRecords } from "./record.types.ts";

export const stallsPath = (stateDirectory: string): string => join(stateDirectory, "reviewer-stalls.json");

/** Keeps `record` for the head `key` in `stateDirectory`, or drops the head's record when it is null. */
export function writeStall(stateDirectory: string, key: string, record: StallRecord | null): void {
  const { [key]: before, ...others } = readStalls(stateDirectory);
  if (record === null && before === undefined) return;
  const path = stallsPath(stateDirectory);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.next`, `${JSON.stringify(record === null ? others : { ...others, [key]: record }, null, 2)}\n`);
  renameSync(`${path}.next`, path);
}

/** The records in `stateDirectory`, none for a missing file. A file that cannot be read THROWS: read as empty it would continue and replace a reviewer again. */
export function readStalls(stateDirectory: string): StallRecords {
  const path = stallsPath(stateDirectory);
  if (!existsSync(path)) return {};
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecords(parsed)) throw new Error(`${path} is not a record of stalled reviewers`);
  return parsed;
}

const isRecords = (value: unknown): value is StallRecords =>
  typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every((each) => typeof each === "object" && each !== null);

/** Whether the reviewer of the head `key`, by the records in `stateDirectory`, is stalled, or was and has not said anything since, so that one herdr calls working may be retired. THROWS as {@link readStalls} does: a record that cannot be read is not a healthy reviewer. */
export function isStalled(stateDirectory: string, key: string): boolean {
  const record = readStalls(stateDirectory)[key];
  return record?.stalledAt !== undefined || record?.failed !== undefined;
}

/** Whether a reviewer started for the head `key`, by the records in `stateDirectory`, stands in for a stalled one, and so starts on the fallback model. Records that cannot be read say no, since a start must not fail on them: the sweep reports the file. */
export function isStartingOnFallback(stateDirectory: string, key: string): boolean {
  const read = attempt(() => readStalls(stateDirectory)[key]);
  return read.ok && (read.value?.replacedAt !== undefined || read.value?.fallback === true);
}
