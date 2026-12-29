/** The mark of a run's released files, written from what the queue records (HEY-595): the worker's hook refuses a change to what it names. */
import { join } from "node:path";

import { writeKept } from "../../lib/state-files/kept-writes.ts";
import type { MarkedPath, ReleasedMark } from "../hook/released-files.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, runPlace } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { RELEASED_FILE } from "../worker-files/run-file-names.ts";

/** Every ticket of the run `entry` is in, as the queue of `context` has them now: they share one ticket folder, so one mark. */
export const sharingRun = (context: PoolContext, entry: Entry): Entry[] => {
  const { entries } = context.store.get();
  return entries.filter((other) => (entry.batch === undefined ? other.ticket.key === entry.ticket.key : other.batch === entry.batch));
};

/** What is said when the mark of `entry` cannot be written: the mark is as it was, which refuses more and never less. */
export const sayUnmarked = (entry: Entry) => (error: unknown): void => {
  log(`${entry.ticket.key}: the files it gave up could not be marked: ${messageOf(error)}`);
};

/**
 * Write the mark of the run `entry`: the paths given, or those its records say it gave up or another run has. An empty list marks nothing.
 * @param context the pool
 * @param entry the run
 * @param given the paths to mark in place of the recorded ones, with those still held, for the read that is about to start
 */
export async function writeMark(context: PoolContext, entry: Entry, given: Pick<ReleasedMark, "paths" | "except"> = recorded(sharingRun(context, entry))): Promise<void> {
  const place = runPlace(context, entry);
  const mark: ReleasedMark = { folder: place.folder, branch: entry.ticket.branch, ...given };
  return writeKept(join(place.dir, RELEASED_FILE), `${JSON.stringify(mark)}\n`);
}

function recorded(members: readonly Entry[]): Pick<ReleasedMark, "paths" | "except"> {
  const records = members.map((member) => member.fileRelease).filter((record) => record !== undefined);
  const paths: MarkedPath[] = records.flatMap(({ released = [], out = [] }) => [...released.map((path) => ({ path })), ...out]);
  return { paths, except: records.flatMap(({ unmerged = [] }) => unmerged) };
}
