// @ts-check
/**
 * What the board has judged of the merge queue's removals, one entry for each pull request, in `queue-unstarted.json` of its state directory (HEY-545). The three paths that answer a removal count here, so that a head is put back once also when its pull request moves from one path to another, and across a restart.
 * The file is written beside the old one and renamed over it.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { QueueReturn, QueueReturns } from "./queue-returns.types.ts";

/** How long an entry is kept after the board last looked at it: one of a pull request still watched is never dropped, or its head would be put back a second time. */
export const KEEP_MS = 14 * 24 * 60 * 60_000;

/** The file the record is kept in, in the board's state directory `stateDirectory`. */
export const queueReturnsPath = (stateDirectory: string): string => join(stateDirectory, "queue-unstarted.json");

const isEntry = (value: unknown): value is QueueReturn => typeof value === "object" && value !== null && typeof (value as QueueReturn).head === "string" && typeof (value as QueueReturn).at === "number";

/** The record in `stateDirectory`, empty when there is no file. A file that cannot be read THROWS: read as empty, it would forget what was put back and do it again. */
export function loadQueueReturns(stateDirectory: string): QueueReturns {
  const path = queueReturnsPath(stateDirectory);
  if (!existsSync(path)) return {};
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed) || !Object.values(parsed).every(isEntry)) throw new Error(`${path} is not a record of the board's answers to the merge queue's removals`);
  return parsed as QueueReturns;
}

/** Keep `entry` for the pull request at `url` in `stateDirectory`, and drop the other entries not looked at for more than {@link KEEP_MS} at `now`. */
export function keepQueueReturn(stateDirectory: string, url: string, { entry, now }: Readonly<{ entry: QueueReturn; now: number }>): void {
  const recent = Object.entries(loadQueueReturns(stateDirectory)).filter(([, { at, seen = at }]) => now - seen <= KEEP_MS);
  const path = queueReturnsPath(stateDirectory);
  const next = `${path}.next`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, `${JSON.stringify({ ...Object.fromEntries(recent), [url]: { ...entry, seen: now } }, null, 2)}\n`);
  renameSync(next, path);
}
