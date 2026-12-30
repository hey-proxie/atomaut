// @ts-check
/**
 * The pull requests that ended written into each finished run's `outcome.json` (`../outcome-file.ts`): one file at a time, in the order the board's passes began.
 */

import { join } from "node:path";

import { attemptAsync, messageOf } from "../../../lib/attempt.ts";
import { untilStop } from "../../pool/board-stop.ts";
import { log,runPlace } from "../../pool/pool-state.ts";
import { logOf } from "../../queue/run-log.ts";
import { OUTCOME_FILE } from "../../ticket-source/outcome.ts";
import { settledPulls,writeSettled } from "../outcome-file.ts";
import type { OutcomeFiles, SettledWriteResult } from "../outcome-file.types.ts";
import type { Pass } from "../sweep.types.ts";
import type { DueLists } from "./outcome-writes.types.ts";
import { finishedRuns } from "./pass.ts";

/**
 * Write the outcome files of the finished runs, once the passes of this board that began before this one have written theirs: one file at a time, so an older list never lands after a newer one.
 * @param pass what the pass works on
 * @param files the file calls
 */
export async function writeOutcomeFiles(pass: Pass, files: OutcomeFiles): Promise<void> {
  const { turns } = pass.memory;
  const turn = writeAfter(turns.last, pass, files);
  turns.last = turn;
  await turn;
}

async function writeAfter(before: Promise<unknown>, pass: Pass, files: OutcomeFiles): Promise<void> {
  await Promise.allSettled([before]);
  const runs = finishedRuns(pass.ctx);
  for (const { ticket } of untilStop(runs)) await writeOutcomeFile(pass, ticket.key, files);
}

/**
 * Write the pull requests of the run of `key` that ended into its `outcome.json`, once every one of them has and what the file records of each is known. A run whose lists are the ones last written or found is not read. A write that fails is
 * logged and tried again at the next refresh.
 * @param pass what the pass works on
 * @param key the ticket's key
 * @param files the file calls
 */
async function writeOutcomeFile(pass: Pass, key: string, files: OutcomeFiles): Promise<void> {
  const due = listsDue(pass, key);
  if (due === null || pass.memory.written.get(key) === due.lists) return;
  const isStillWanted = (): boolean => listsDue(pass, key)?.lists === due.lists;
  const path = join(runPlace(pass.ctx, due.entry).dir, OUTCOME_FILE);
  const written = await attemptAsync(() => writeSettled(path, due.settled, { files, isStillWanted }));
  if (written.ok) keepWritten(pass, due, written.value);
  else log(`pull merges: ${key}'s ${OUTCOME_FILE} could not be written: ${messageOf(written.error)}; it is tried again at the next refresh`);
}

/**
 * The finished run of ticket `key` as the queue holds it now, and the lists its outcome file is to carry, or null when there are none to write. A batch's file, which several tickets share, is never written.
 * @param pass what the pass works on
 * @param key the ticket's key
 */
function listsDue(pass: Pass, key: string): DueLists | null {
  const queue = pass.ctx.store.get();
  const entry = queue.entries.find((each) => each.ticket.key === key && each.phase === "finished");
  if (entry === undefined || entry.batch !== undefined) return null;
  const settled = settledPulls(entry, logOf(queue, key), pass.memory.closedTimes);
  return settled === null ? null : { entry, settled, lists: JSON.stringify(settled) };
}

/**
 * Remember the lists of a run whose file now needs no other write, and log one that was written. A superseded write is remembered as nothing, so the next refresh decides afresh.
 * @param pass what the pass works on
 * @param due the run and its lists
 * @param result what became of the write
 */
function keepWritten(pass: Pass, due: DueLists, result: SettledWriteResult): void {
  if (result === "superseded") return;
  const { key } = due.entry.ticket;
  pass.memory.written.set(key, due.lists);
  if (result === "written") log(`${key}: ${OUTCOME_FILE} records ${due.settled.merged.length} merged and ${due.settled.closed.length} closed pull requests`);
}
