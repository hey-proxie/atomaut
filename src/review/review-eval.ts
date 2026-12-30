/**
 * agent-org#1268: THE REVIEWER'S SKILL IS PROVEN ON A LABELLED SET BEFORE IT IS SWITCHED ON, AND THE PROOF CAN BE RUN AGAIN.
 *
 * `src/skills/row-review/SKILL.md` is what a reviewer reviews with behind `review.rowReviewSkill`. Whether it makes the reviewer stop approving pull requests that skip a Done-when item,
 * copy a helper or "test" by regex is a MEASUREMENT, not an opinion, so the measurement is kept and can be run again: a set of merged pull requests whose verdict was read blind (a11ign#928,
 * comment 6133595219), each reviewed OFFLINE by the same reviewer model with the skill named, and the agreement printed.
 *
 * NO `gh` CALL IS MADE HERE OR IN `review-eval/`. The reads and the reviewer are `EvalDependencies`, supplied by `scripts/evals/review-eval.ts`: a harness over closed pull requests is not the machinery's
 * ticket port (`gh-call-ratchet.test.ts`), and the tests hand in fixtures.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { MainIo, PooledWork, RunIo } from "./review-eval.types.ts";
import { evaluateOne } from "./review-eval/evaluate.ts";
import type { EvalDependencies } from "./review-eval/evaluate.types.ts";
import { planOf } from "./review-eval/flags.ts";
import type { Plan } from "./review-eval/flags.types.ts";
import { REVIEWER_EFFORT, REVIEWER_MODEL } from "./review-eval/reviewer.ts";
import { report, score } from "./review-eval/score.ts";

/**
 * The command. Returns the exit code: 0 pass or no requirement, 1 below the requirement, 2 a refusal. `argv` is what follows the script name.
 * @param argv what follows the script name
 * @param dependencies the reads and the reviewer the run is given
 * @param io the seams the run reports through, and where its scratch trees and the skill come from
 */
export async function main(argv: readonly string[], dependencies: EvalDependencies, io: MainIo = {}): Promise<number> {
  const { out = (text: string) => process.stdout.write(text), err: error = (text: string) => process.stderr.write(text) } = io;
  const plan = planOf(argv, error);
  if (plan === null) return 2;
  return runPlan(plan, dependencies, { out, workDir: io.workDir, skillSource: io.skillSource });
}

/**
 * Runs the plan: each pull request is evaluated, and the report is written through `out`.
 * @param plan what the flags asked for
 * @param dependencies the reads and the reviewer the run is given
 * @param io the report's seam, and where the scratch trees and the skill come from
 * @returns the exit code
 */
async function runPlan(plan: Plan, dependencies: EvalDependencies, io: RunIo): Promise<number> {
  const model = plan.options.get("model") ?? REVIEWER_MODEL;
  const effort = plan.options.get("effort") ?? REVIEWER_EFFORT;
  const work = io.workDir ?? mkdtempSync(join(tmpdir(), "review-eval-"));
  const results = await pooled(plan.chosen, Number(plan.options.get("jobs") ?? "4"), (pr) => evaluateOne(pr, dependencies, { workDir: work, model, effort, skillSource: io.skillSource }));
  const scored = score(results, plan.require);
  io.out(report(results, scored, { require: plan.require, model, effort }));
  return scored.pass === false ? 1 : 0;
}

/** Run `items` through `work`, at most `jobs` at once, keeping the order. */
async function pooled<T, R>(items: readonly T[], jobs: number, work: PooledWork<T, R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const lane = async () => {
    for (let at = next++; at < items.length; at = next++) out[at] = await work(items[at]);
  };
  const laneCount = Math.min(Math.max(jobs, 1), items.length);
  await Promise.all(Array.from({ length: laneCount }, lane));
  return out;
}
