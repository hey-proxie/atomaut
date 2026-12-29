/**
 * When the board last took `hold:board` off each pull request (HEY-585), kept in `merge-hold-ends.json` in its state directory beside the holds, so the time a check spent under a hold is not counted as its running. Not in `merge-holds.json`, where a record means the pull
 * request is held. Neither a read nor a write of it stops a hold being lifted.
 *
 * @module
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { HoldEnd, HoldEnds } from "./ends.types.ts";

/** How long an end is kept: far longer than any check runs. */
const KEPT_MS = 7 * 24 * 60 * 60_000;

/** The write under way of each state directory, which the next one waits for: two lifts at once would each write over the other's end. */
const WRITES = new Map<string, Promise<unknown>>();

/** Where the record is, in the board's state at `stateDirectory`. */
export const mergeHoldEndsPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "merge-hold-ends.json");

/** When the hold on the pull request at `url` last ended, by the record in `stateDirectory`, or undefined when none is known. */
export async function holdEndOf(stateDirectory: string, url: string): Promise<number | undefined> {
  const ends = await readEnds(stateDirectory);
  return ends[url];
}

/** Record in `stateDirectory` that the hold on the pull request at `url` of `end` ended at its `at`. A write that fails is said on the log. */
export async function recordHoldEnd(stateDirectory: string, end: HoldEnd): Promise<void> {
  const previous = WRITES.get(stateDirectory);
  const written = attemptAsync(async () => {
    await previous;
    return writeEnd(stateDirectory, end);
  });
  WRITES.set(stateDirectory, written);
  const result = await written;
  if (!result.ok) log(`when the hold on ${end.url} ended could not be recorded, so its checks are timed from their start: ${messageOf(result.error)}`);
}

/** The record in `stateDirectory` with the end `at` of the hold on `url` added and the ends older than {@link KEPT_MS} dropped, written whole, through a temporary file renamed over the last one. */
async function writeEnd(stateDirectory: string, { url, at }: HoldEnd): Promise<void> {
  const ends = await readEnds(stateDirectory);
  const kept = Object.entries(ends).filter(([, ended]) => at - ended <= KEPT_MS);
  const path = mergeHoldEndsPath(stateDirectory);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, JSON.stringify({ ...Object.fromEntries(kept), [url]: at }, null, 1));
  await rename(`${path}.tmp`, path);
}

/** The record in `stateDirectory`: empty when there is none yet, or, said on the log, when it cannot be read. */
async function readEnds(stateDirectory: string): Promise<HoldEnds> {
  const read = await attemptAsync(async () => JSON.parse(await readFile(mergeHoldEndsPath(stateDirectory), "utf8")) as HoldEnds);
  if (read.ok) return { ...read.value };
  if ((read.error as NodeJS.ErrnoException).code !== "ENOENT") log(`the record of ended holds could not be read, so no end is known: ${messageOf(read.error)}`);
  return {};
}
