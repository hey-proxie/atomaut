// @ts-check
/**
 * What the board keeps of each reviewer it watches for a stall (HEY-260), by `url@head`, in `reviewer-stalls.json` of the state directory: written before each action, so a restart of the board neither continues a
 * reviewer twice nor forgets that it did. A file of its own, since a restart of a reviewer erases what the pool remembers of the pull request. It imports nothing of the pool, which reads it.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { attempt } from "../../lib/attempt.ts";

/**
 * One head's record. `output` is the digest the reviewer last showed and `outputAt` when it first showed it; `errorAt` the first look of an unbroken run of looks showing a provider error, `error` the last such line.
 * `rebase` marks that the next look is the new baseline, since the board's own message is in the pane. `stalledAt` is when a stall not yet recovered began. `nudgedAt` and `replacedAt` are when the reviewer was
 * continued and replaced, once each per head, `refused` that one continue was refused and is tried once more, and `failed` why the head is not recovered. `fallback` is set for a head a person restarted while it was stalled.
 */
export type StallRecord = Readonly<{
  output?: string; outputAt?: number; errorAt?: number; error?: string; rebase?: true; stalledAt?: number;
  nudgedAt?: number; replacedAt?: number; refused?: true; failed?: string; fallback?: true;
}>;

export type StallRecords = Readonly<Record<string, StallRecord>>;

export const stallsPath = (stateDir: string): string => join(stateDir, "reviewer-stalls.json");

/** Keeps `record` for the head `key` in `stateDir`, or drops the head's record when it is null. */
export function writeStall(stateDir: string, key: string, record: StallRecord | null): void {
  const { [key]: before, ...others } = readStalls(stateDir);
  if (record === null && before === undefined) return;
  const path = stallsPath(stateDir);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.next`, `${JSON.stringify(record === null ? others : { ...others, [key]: record }, null, 2)}\n`);
  renameSync(`${path}.next`, path);
}

/** The records in `stateDir`, none for a missing file. A file that cannot be read THROWS: read as empty it would continue and replace a reviewer again. */
export function readStalls(stateDir: string): StallRecords {
  const path = stallsPath(stateDir);
  if (!existsSync(path)) return {};
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecords(parsed)) throw new Error(`${path} is not a record of stalled reviewers`);
  return parsed;
}

const isRecords = (value: unknown): value is StallRecords =>
  typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every((each) => typeof each === "object" && each !== null);

/** Whether the reviewer of the head `key`, by the records in `stateDir`, is stalled, or was and has not said anything since, so that one herdr calls working may be retired. */
export function isStalled(stateDir: string, key: string): boolean {
  const record = peekStall(stateDir, key);
  return record?.stalledAt !== undefined || record?.failed !== undefined;
}

/** Whether a reviewer started for the head `key`, by the records in `stateDir`, stands in for a stalled one, and so starts on the fallback model. */
export function startsOnFallback(stateDir: string, key: string): boolean {
  const record = peekStall(stateDir, key);
  return record?.replacedAt !== undefined || record?.fallback === true;
}

/** The record of the head `key` in `stateDir`, or null when there is none or the file cannot be read, which the sweep reports and a start must not fail on. */
function peekStall(stateDir: string, key: string): StallRecord | null {
  const read = attempt(() => readStalls(stateDir)[key] ?? null);
  return read.ok ? read.value : null;
}
