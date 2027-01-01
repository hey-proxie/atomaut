/**
 * One path's turn in a run: classify it, then (under `--apply`) remove it, and put what became of it in the run's report.
 */
import { basename } from "node:path";

import { isSetAsideByBoard, openOwnDirectory } from "../lib/state-files/set-aside.ts";
import type { BeforeListing } from "../lib/state-files/set-aside.types.ts";
import { claimRefusal, recordRemoval } from "../worktree/worktree-removal.ts";
import { DOOMED_PREFIX } from "./family-names.ts";
import type { Pause, PruneDependencies, PruneReport, Verdict } from "./index.types.ts";
import type { SweepGiven } from "./sweep-one.types.ts";
import { claimOnTrees, isRemovedByWalk, removeRecorded } from "./tree-removal.ts";
import type { RemovalOutcome } from "./tree-removal.types.ts";
import { classifyEntry } from "./verdicts.ts";

/**
 * A synchronous sleep: the whole tool is synchronous, and the pause is the point of the run's shape.
 * @param ms the pause, in milliseconds
 */
export const sleep: Pause = (ms): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};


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
  if (isDryRun(given.deps)) {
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

function claimedVerdict(path: string, verdict: Verdict, dependencies: PruneDependencies): Verdict | null {
  const { claim = claimRefusal } = dependencies;
  const claimed = claimOnTrees(path, claim, isDryRun(dependencies) ? undefined : setAsideOpener(path, dependencies));
  return claimed.refused ? { ...verdict, verdict: "refuse", reason: claimed.reason } : null;
}

function isDryRun(dependencies: PruneDependencies): boolean {
  const { dryRun = true } = dependencies;
  return dryRun;
}

function removeClassified(path: string, verdict: Verdict, given: SweepGiven): void {
  const { remove, record = recordRemoval, pause = sleep } = given.deps;
  const remover = remove ?? ((target) => isRemovedByWalk(target, { budget: given.budget, pause, beforeListing: setAsideOpener(target, given.deps) }));
  const outcome = removeRecorded(path, given.tmpRoot, { remove: remover, record, family: verdict.family });
  reportOutcome(path, outcome, given.report);
  if (remove !== undefined) given.budget.spend();
}

/**
 * What opens the directories of `path` that cannot be listed, when it is a set-aside tree (the board's, or one already renamed to {@link DOOMED_PREFIX}), and `undefined` otherwise.
 * Only the directories of `uid`, the user whose entries the run may sweep (`dependencies.uid`), are opened.
 */
function setAsideOpener(path: string, { uid = process.getuid?.() }: PruneDependencies): BeforeListing | undefined {
  const isSetAside = basename(path).startsWith(DOOMED_PREFIX) || isSetAsideByBoard(path);
  return isSetAside && uid !== undefined ? (directory) => openOwnDirectory(directory, uid) : undefined;
}

function reportOutcome(path: string, outcome: RemovalOutcome, report: PruneReport): void {
  if (outcome.failure !== null) report.failed.push({ path, reason: outcome.failure });
  else if (outcome.finished) report.removed.push(path);
  else report.partial.push(outcome.path);
}
