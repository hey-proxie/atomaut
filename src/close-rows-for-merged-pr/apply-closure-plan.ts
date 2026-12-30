/**
 * Applies a resolved closure plan through the effects it is given: which rows close, which lose their claim labels, and what is reported.
 * Imports are relative: the close job runs with no install or build.
 */

import { ANSWER_PREFIX } from "../holds/waiting-condition.ts";
import type { LabelledRow, OwedAnswer } from "../index.types.ts";
import type { CloseOpenRowsInput, ClosureContext, ClosureEffects, ClosurePlanRows, ClosureResult, ClosureStep } from "./apply-closure-plan.types.ts";
import { prName } from "./row-names.ts";

/** The effects `applyClosurePlan` performs, each of which reaches GitHub when live. */
const CLOSURE_EFFECTS = (["closeOne", "strip", "settle"] as const);

/**
 * Applies a resolved `closurePlan`: strips every already-closed row's claim labels (#776/#791 -- GitHub
 * can close a row NATIVELY, before this script ever runs, so `already` needs the identical strip `close`
 * gets), then closes each still-open row and strips its labels too. Split out of `main` so the WIRING --
 * which rows get closed, which get stripped, and that `already` is never silently skipped -- is
 * unit-testable without a live `gh` call, the same reason `close-rows-sweep.ts`'s own `closeOnePr` is
 * split out of ITS `main`. The effects are injected so a test can prove call order and arguments.
 *
 * #1400: THE THREE EFFECTS ARE REQUIRED, AND NONE HAS A LIVE DEFAULT. Each used to default to the real one, so a
 * test that injected two reached the third: two tests in `close-rows-on-merge.test.ts` called the LIVE Project 2
 * mover for #677 and #344 on every local run. Measured behind a `gh` shim: 2 board queries and 2 "could not move"
 * lines, with the file still 28 / 0, because `settleClosedStatus` never throws -- so pass/fail could not show it.
 * A missing effect is now refused by name before any effect runs, and `main()` passes `liveClosureEffects()`.
 *
 * #1877: `skip` is applied BEFORE the close loop and touches nothing -- no close, no strip, no Status
 * move. A row reopened after this exact PR merged already has a session's own reasoning on it; this
 * function's job is to leave that reasoning standing, not to weigh in under it.
 *
 * #2202: `owed` IS REPORTED, ROW BY ROW, BEFORE ANY STRIP -- the record of the question outlives the close because
 * `labelsToStrip` never takes `answer:*`, and this says so on the row (`owedNote`, for a row this run closes)
 * and in the job log (for every row, including one GitHub closed natively first).
 *
 * `already` rows are stripped too, because a row's claim is as stale when GitHub closed it natively a second before this script ran as when this script closed it.
 * The settle answer is read, not dropped: a bare settle call would let a run that moved no Status exit as done (#1299).
 * @param given the rows to close and to strip, the owed answers and the unreadable declared rows
 * @param given.close the open rows this merge closes
 * @param given.already the rows closed before this script ran
 * @param given.skip the rows reopened after this merge, left alone: a session's reasoning on them stands
 * @param given.owed the rows that leave the open population still owing an answer
 * @param given.unreadable the declared rows that could not be read, named and never closed
 * @param context the pull request's reference, merge sha, repository and basis
 * @param context.prNumber the pull request as its repository names it
 * @param context.sha the merge's commit sha
 * @param context.repo the repository the rows are in
 * @param context.basis whose word the closure is made on
 * @param effects the close, strip and settle effects, each required
 * @returns rows that could not be closed, the refusal for each closed row whose Status did not move, the rows left alone, and the owed answers
 */
export function applyClosurePlan({ close, already, skip = [], owed = [], unreadable = [] }: ClosurePlanRows, context: ClosureContext, effects: ClosureEffects): ClosureResult {
  assertEffectsGiven(effects);
  const step: ClosureStep = { owed, ctx: context, effects, unsettled: [] };
  for (const row of already) finishAlready(row, step);
  const skipped = skippedRows(skip, context.prNumber);
  const failed = closeOpenRows({ close, unreadable, step });
  return { failed, unsettled: step.unsettled, skipped, owed: owed.filter((o) => !failed.includes(o.number)) };
}

function assertEffectsGiven(effects: ClosureEffects): void {
  const missing = CLOSURE_EFFECTS.filter((name) => typeof effects?.[name] !== "function");
  if (missing.length > 0) {
    throw new Error(`applyClosurePlan: no ${missing.join(", ")} given -- every effect is required, because a `
      + "defaulted one is a live GitHub call (#1400: tests reached the real Project 2 mover through the one they omitted).");
  }
}

function finishAlready({ number: rowNumber, labels }: LabelledRow, step: ClosureStep): void {
  console.log(`CLOSE-ROWS: #${rowNumber} ALREADY CLOSED -- left alone.`);
  finishRow(rowNumber, labels, step);
}

function skippedRows(skip: LabelledRow[], prNumber: string): number[] {
  return skip.map(({ number: rowNumber }) => {
    console.log(`CLOSE-ROWS: #${rowNumber} SKIPPED -- reopened after PR ${prName(prNumber)} merged; left alone (#1877).`);
    return rowNumber;
  });
}

function closeOpenRows({ close, unreadable, step }: CloseOpenRowsInput): number[] {
  const failed: number[] = [...unreadable];
  for (const { number: rowNumber, labels } of close) {
    if (!didCloseAndFinish(rowNumber, labels, step)) failed.push(rowNumber);
  }
  return failed;
}

function didCloseAndFinish(rowNumber: number, labels: string[], step: ClosureStep): boolean {
  const owedBy = step.owed.filter((o) => o.number === rowNumber).map((o) => o.session);
  const closed = step.effects.closeOne(rowNumber, { ...step.ctx, owedBy });
  if (!closed) return false;
  finishRow(rowNumber, labels, step);
  return true;
}

function finishRow(rowNumber: number, labels: string[], step: ClosureStep): void {
  reportOwed(rowNumber, step.owed);
  step.effects.strip(rowNumber, labels, { repo: step.ctx.repo });
  step.unsettled.push(...step.effects.settle(rowNumber).refused);
}

function reportOwed(rowNumber: number, owed: OwedAnswer[]): void {
  const owedHere = owed.filter((o) => o.number === rowNumber);
  for (const { session } of owedHere) {
    console.log(`CLOSE-ROWS: #${rowNumber} IS CLOSED STILL OWING AN ANSWER from ${session} -- \`${ANSWER_PREFIX}${session}\` `
      + "KEPT, and the gate keeps waking that session (#2202).");
  }
}
