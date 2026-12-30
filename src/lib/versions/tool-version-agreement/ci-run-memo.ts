/** What a finished CI run's log said, kept in a file so the log is read once. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { CiVersion, RunMemo } from "../tool-version-agreement.types.ts";

/** A memo value for a run whose resolver took the newest tag at run time: the tag, then this. A bare tag (every memo written before #3746) is a pinned one. */
const NEWEST_AT_RUN = " newest";

/**
 * A MEMO OF WHAT A FINISHED RUN'S LOG SAID, by run id: a completed run's log never changes, and reading one is a download the tick would repeat every two minutes. It is not state of the
 * signal (the signal is recomputed from the readings every time); deleting the file costs one download.
 * @param path the memo file
 */
export function memoFile(path: string): RunMemo {
  return {
    get: (runId: number) => memoizedVersion(readMemo(path), runId),
    set: (runId: number, found: CiVersion) => writeMemo(path, runId, entryOfVersion(found)),
  };
}

/**
 * The file holds `null` for a run whose log named no version, and has no key for a run not read yet.
 * @param memo the memo file's entries, by run id
 * @param runId the run asked about
 */
function memoizedVersion(memo: Record<string, string | null>, runId: number): CiVersion | undefined {
  const entry = memo[runId];
  return entry === undefined ? undefined : fromMemo(entry);
}

/** @param memoized the entry of a run that has been read */
function fromMemo(memoized: string | null): CiVersion {
  if (memoized !== null && memoized.endsWith(NEWEST_AT_RUN)) return { version: memoized.slice(0, -NEWEST_AT_RUN.length), resolvesNewest: true };
  return { version: memoized };
}

/** @param found what a run's log named */
function entryOfVersion(found: CiVersion): string | null {
  const { version, resolvesNewest } = found;
  return version !== null && resolvesNewest === true ? `${version}${NEWEST_AT_RUN}` : version;
}

function readMemo(path: string): Record<string, string | null> {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, string | null>;
  } catch {
    return {};
  }
}

function writeMemo(path: string, runId: number, version: string | null): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ ...readMemo(path), [runId]: version }));
}
