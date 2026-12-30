// @ts-check
/**
 * What the board and the checks file record of the check runs: which are unfinished, the verifier a check holds, and a new run's id.
 */

import type { CheckRecord, ChecksFile } from "../../after-merge/checks.ts";
import { isCheckRun } from "../../after-merge/verify/check-runs.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { WriterRun } from "../../queue/queue-entries-and-outcomes.ts";

/**
 * The unfinished check runs of the queue.
 * @param context the pool's context
 */
export const unfinishedCheckRuns = (context: PoolContext): WriterRun[] => (context.store.get().writers ?? []).filter((run) => isCheckRun(run.mode) && run.mode !== "here" && run.phase !== "finished");

/** The file with the verifier of check `id` recorded as `verifier`: the run queued for it and the tries so far, or no run (`run: null`) once the one it had ended with no result, so another may be given the check. PURE.
 * @param file the checks file
 * @param id the check's id
 * @param verifier the verifier record to set on the check
 */
export const withVerifier = (file: ChecksFile, id: string, verifier: CheckRecord["verifier"]): ChecksFile =>
  ({ checks: { ...file.checks, [id]: { ...file.checks[id], verifier } } });

/**
 * A run id no other run on the board holds: the prefix, the time and the first counter that is free.
 * @param context the pool's context
 * @param prefix the letter the id starts with, which tells the kind of run
 */
export function freshId(context: PoolContext, prefix: string): string {
  const taken = new Set((context.store.get().writers ?? []).map(({ id }) => id));
  for (let counter = 0; ; counter += 1) {
    const id = `${prefix}${context.now().toString(36)}${counter}`;
    if (!taken.has(id)) return id;
  }
}
