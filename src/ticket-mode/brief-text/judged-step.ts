/** @file The plan step a pull request is judged against (HEY-323), PURE. A step may take several pull requests, and until its last one each says `Partial: step N of M` with N the last step finished, so N is not the step under review. */

import { partialLineOf, partOfStepOf, stepNamed } from "../board-view/plan-steps.ts";
import type { MergedStep, PlanStep } from "../board-view/plan-steps.types.ts";

/** A step whose pull requests merged, with their web addresses. */
export type DeliveredStep = Readonly<{ step: number; prs: readonly string[] }>;

/** The step a pull request is judged against. `part` is set when that is not the step its `Partial:` line names, and `merged` holds the steps already delivered, left out when there are none. */
export type JudgedStep = PlanStep & Readonly<{ part?: true; merged?: readonly DeliveredStep[] }>;

/** The steps of `record` that pull requests other than `url` delivered. An `open` record is a step only stacked on, not merged; a `counted` one is the board's guess at a step no `Partial:` line named; and this pull request's own record must not make its own step count as delivered. */
const deliveredBy = (record: readonly MergedStep[], url: string): DeliveredStep[] =>
  record.filter(({ open, counted, prs }) => open !== true && counted !== true && !prs.includes(url)).map(({ step, prs }) => ({ step, prs }));

/**
 * The step the pull request at `url`, whose description is `body`, is judged against, given the run's `record` of steps. Null for a body with no `Partial:` line, which finishes its ticket and is held to the whole of it, and for one whose lines
 * name no step. PURE.
 */
export function judgedStepOf(body: string, record: readonly MergedStep[], url: string): JudgedStep | null {
  const partial = partialLineOf(body);
  if (partial === null) return null;
  const finished = stepNamed(partial);
  const declared = partOfStepOf(body) ?? finished;
  if (declared === null) return null;
  const merged = deliveredBy(record, url);
  const step = unmergedFrom(declared, merged);
  return { step, of: declared.of, ...(step === finished?.step ? {} : { part: true as const }), ...(merged.length === 0 ? {} : { merged }) };
}

/** `step` of `of` while it is not among the `delivered`, else the step after the last delivered one; `step` again when the plan has no such step. */
function unmergedFrom({ step, of }: PlanStep, delivered: readonly DeliveredStep[]): number {
  if (!delivered.some((each) => each.step === step)) return step;
  const next = Math.max(...delivered.map((each) => each.step)) + 1;
  return next > of ? step : next;
}
