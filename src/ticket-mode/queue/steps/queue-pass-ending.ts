// @ts-check
/**
 * How a finished pass of a repeating step ended, and the words of the pass after it (HEY-301) -- PURE
 *
 * Apart from `queue-next-pass.ts`, which queues what follows: a person's Queue (`queue-next-step.ts`) reads the same endings, and the sweep imports that module.
 */
import { settledByPulls } from "../../board-view/pull-requests/pull-settled.ts";
import type { PlanStep, RunPass } from "../../board-view/steps/plan-steps.types.ts";
import { passOfRun } from "../../board-view/steps/plan-steps/card-lines.ts";
import { stepNamed, wordsAfterPass } from "../../board-view/steps/plan-steps/declaration.ts";
import { openPulls, RESULT_KINDS, type ViewEntry } from "../../board-view/view-types-and-filters.ts";

/**
 * The step after the loop, when the pass `entry` said the loop is done with no pull request: a `checked` with `finished: false` whose `left` names `step <S> of <M>` for the pass's own step S, with S below M. Null for any other run. PURE.
 */
export function loopDoneStep(entry: ViewEntry): PlanStep | null {
  const { outcome } = entry;
  const pass = idlePassOf(entry);
  if (pass === null || outcome?.kind !== "checked" || outcome.finished !== false) return null;
  const named = stepNamed(outcome.left ?? "");
  return named !== null && named.step === pass.step && named.step < named.of ? { step: named.step + 1, of: named.of } : null;
}

/**
 * The pass the finished run `entry` was when it merged nothing, or null for any other run: it ended `checked` with its ticket not finished and no pull request left open, or every one of its pull requests closed unmerged. A crash, a `needs-human` and a run with no outcome are not
 * among these: the board's retries or a person answer them. PURE.
 */
export function idlePassOf(entry: ViewEntry): RunPass | null {
  if (entry.phase !== "finished") return null;
  const { outcome } = entry;
  const isUnfinishedCheck = outcome?.kind === "checked" && outcome.finished !== true && settledByPulls(entry) !== "completed" && openPulls(entry).length === 0;
  const isClosedUnmerged = RESULT_KINDS.has(outcome?.kind ?? "") && settledByPulls(entry) === "cancelled";
  return isUnfinishedCheck || isClosedUnmerged ? passOfRun(entry) : null;
}

/**
 * The words of the pass after `entry`'s: its marker with the number raised, then what the pass said remains. After a `checked` pass that is what it left, else the words of the pass before it. PURE.
 * @param entry the finished run
 * @param run the pass that run was
 */
export function nextPassWords(entry: ViewEntry, run: RunPass): string {
  const { pass, step, words } = run;
  const left = entry.outcome?.kind === "checked" ? entry.outcome.left : undefined;
  return `pass ${pass + 1} of step ${step} (repeats)${left === undefined ? wordsAfterPass(words) : `: ${left}`}`;
}
