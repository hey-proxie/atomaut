/**
 * One path's turn in a run: classify it, then (under `--apply`) remove it, and put what became of it in the run's report.
 */
import { claimRefusal, recordRemoval } from "../worktree/worktree-removal.ts";
import type { PruneReport } from "./report-text.ts";
import { RemovalBudget, type PruneDeps } from "./run-options.ts";
import { claimOnTrees, removeFromLeaves, removeRecorded, type RemovalOutcome } from "./tree-removal.ts";
import { classifyEntry, type Authorities, type Verdict } from "./verdicts.ts";

/**
 * A synchronous sleep: the whole tool is synchronous, and the pause is the point of the run's shape.
 * @param ms the pause, in milliseconds
 */
const sleep: (ms: number) => void = (ms): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

export type SweepGiven = { tmpRoot: string; authorities: Authorities; budget: RemovalBudget; report: PruneReport; deps: PruneDeps; };

/**
 * One path's turn: classify it, then (under `--apply`) remove it, putting the outcome in `report`.
 * A whole directory goes, and any worktree inside it goes too, so the row of each is read first, even in the dry run, since a listed path must be one `--apply` removes.
 * A remover handed in does not spend the budget itself, so a run over one still stops after `maxRemovals` paths.
 * @param path the path to classify and maybe remove
 * @param given the run's state: the root, the authorities, the budget, the report and the dependencies
 * @param given.tmpRoot the temp root the path is under
 * @param given.authorities what each authority read
 * @param given.budget the removals left in the run
 * @param given.report the report being filled
 * @param given.deps the injected removal, claim, record and pause
 */
export function sweepOne(path: string, given: SweepGiven): void {
  const verdict = removableVerdict(path, given);
  if (verdict === null) {
    return;
  }
  given.report.removable.push(verdict);
  if (dryRunOf(given.deps)) {
    given.budget.spend();
    return;
  }
  removeClassified(path, verdict, given);
}

function removableVerdict(path: string, given: SweepGiven): Verdict | null {
  const verdict = classifyEntry(path, given.tmpRoot, given.authorities);
  const refusal = verdict.verdict === "refuse" ? verdict : claimedVerdict(path, verdict, given.deps);
  if (refusal !== null) {
    given.report.refused.push(refusal);
    return null;
  }
  return verdict;
}

function claimedVerdict(path: string, verdict: Verdict, deps: PruneDeps): Verdict | null {
  const { claim = claimRefusal } = deps;
  const claimed = claimOnTrees(path, claim);
  return claimed.refused ? { ...verdict, verdict: "refuse", reason: claimed.reason } : null;
}

function dryRunOf(deps: PruneDeps): boolean {
  const { dryRun = true } = deps;
  return dryRun;
}

function removeClassified(path: string, verdict: Verdict, given: SweepGiven): void {
  const { remove, record = recordRemoval, pause = sleep } = given.deps;
  const remover = remove ?? ((target) => removeFromLeaves(target, given.budget, pause));
  const outcome = removeRecorded(path, given.tmpRoot, { remove: remover, record, family: verdict.family });
  reportOutcome(path, outcome, given.report);
  if (remove !== undefined) given.budget.spend();
}

function reportOutcome(path: string, outcome: RemovalOutcome, report: PruneReport): void {
  if (outcome.failure !== null) report.failed.push({ path, reason: outcome.failure });
  else if (outcome.finished) report.removed.push(path);
  else report.partial.push(outcome.path);
}
