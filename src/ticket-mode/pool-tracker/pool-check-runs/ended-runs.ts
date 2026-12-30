// @ts-check
/**
 * Check runs that are over: a verifier run that ended with no result is given another try or closes its check failed, and an old finished run is dismissed.
 */

import type { CheckRecord, ChecksFile } from "../../after-merge/checks.ts";
import { closeCheck } from "../../after-merge/checks.ts";
import { afterMergeChecksPath, changeChecks, loadChecks } from "../../after-merge/store.ts";
import { isCheckRun, MAX_RUN_TRIES } from "../../after-merge/verify/check-runs.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { update } from "../../pool/pool-state.ts";
import { dismissWriter } from "../../queue-store/queue.ts";
import { unfinishedCheckRuns, withVerifier } from "./check-run-records.ts";
import type { CloseResult } from "./ended-runs.types.ts";

/**
 * A verifier run that ended with no result: the check is given to another run, and after {@link MAX_RUN_TRIES} runs it is closed failed, saying how the last ended.
 * @param context the pool's context
 * @param path the path of the checks file
 */
export function settleEndedVerifiers(context: PoolContext, path: string): void {
  const isLive = (id: string): boolean => unfinishedCheckRuns(context).some((run) => run.id === id);
  const ended = Object.values(loadChecks(path).checks).filter((check) => check.state === "open" && check.runner === "agent" && check.verifier?.run !== undefined && check.verifier.run !== null && !isLive(check.verifier.run));
  for (const check of ended) {
    const tries = (check.verifier?.tries ?? 0) - (isBoardEnded(context, check) ? 1 : 0);
    if (tries < MAX_RUN_TRIES) changeChecks(path, (file) => withVerifier(file, check.id, { run: null, tries }));
    else changeChecks(path, (file) => closeResult({ file: { ...file, checks: { ...file.checks, [check.id]: { ...file.checks[check.id], verifier: { run: check.verifier?.run ?? null, tries } } } }, check, why: endedWith(context, check), now: context.now() }));
  }
}

/**
 * What a verifier run that ended without closing its check is told as: its failure, or that it was gone.
 * @param context the pool's context
 * @param check the check whose verifier run ended
 */
function endedWith(context: PoolContext, check: CheckRecord): string {
  const run = (context.store.get().writers ?? []).find((each) => each.id === check.verifier?.run);
  return run?.failure ?? (run === undefined ? "its run is no longer on the board" : "it wrote no result");
}

/** Whether the verifier run of `check` ended for the board's own reasons, which are no try of the check's: it never got an agent, an update stopped it, or the pool restarted under it.
 * @param context the pool's context
 * @param check the check whose verifier run ended
 */
function isBoardEnded(context: PoolContext, check: CheckRecord): boolean {
  const run = (context.store.get().writers ?? []).find((each) => each.id === check.verifier?.run);
  return run !== undefined && (run.workspace === undefined || /^(stopped for the update|the pool restarted)/.test(run.failure ?? ""));
}

/** How long a finished check run stays on the queue before the sweep dismisses it: its result is on its check, and the board keeps no list of them. */
export const CHECK_RUN_KEPT_MS = 24 * 60 * 60_000;

/**
 * Dismiss the finished check runs kept for {@link CHECK_RUN_KEPT_MS} that no open check still reads its ending from.
 * @param context the pool's context
 */
export function dismissOldCheckRuns(context: PoolContext): void {
  const checks = Object.values(loadChecks(afterMergeChecksPath(context.settings.stateDir)).checks);
  const wanted = new Set(checks.flatMap((check) => (check.state === "open" && check.verifier?.run !== undefined && check.verifier.run !== null ? [check.verifier.run] : [])));
  const writers = context.store.get().writers ?? [];
  const old = writers.filter((run) => isCheckRun(run.mode) && run.phase === "finished" && context.now() - (run.finishedAt ?? context.now()) > CHECK_RUN_KEPT_MS && !wanted.has(run.id));
  for (const run of old) update(context, (queue) => dismissWriter(queue, run.id));
}

/**
 * The file with `check` closed failed by the board, with `why` as its evidence. PURE.
 * @param closing the check, and how its run ended
 * @param closing.file the checks file
 * @param closing.check the check to close
 * @param closing.why how its verifier run ended
 * @param closing.now the current time, in milliseconds
 */
function closeResult(closing: CloseResult): ChecksFile {
  const { file, check, why, now } = closing;
  const unanswered: ChecksFile = { checks: { ...file.checks, [check.id]: { ...file.checks[check.id], noResult: true } } };
  const closed = closeCheck(unanswered, check.id, { request: { result: "failed", evidence: `the verifier run ended without a result after ${check.verifier?.tries ?? 0} tries: ${why}`.slice(0, 300), by: "board" }, now });
  return closed.ok ? closed.file : file;
}
