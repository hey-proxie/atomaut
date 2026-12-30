/**
 * One pull request, reviewed offline, and the result it comes to.
 *
 * OFFLINE MEANS NOTHING IS POSTED. The reviewer is handed the pull request's title and body, the row it closes and the diff `baseRefOid...headRefOid` as FILES, and the tree at the head
 * as its working directory, in a read-only sandbox, and is told to run no `gh`. Nothing here writes to GitHub: `EvalDependencies` has no operation that does.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { EvalDependencies, EvaluateOptions, Result, ReviewRequest, ScratchPlace } from "./evaluate.types.ts";
import { reviewerWordsFor,reviewPrompt } from "./prompt.ts";
import { verdictOf } from "./reply-verdict.ts";
import { inputsOf, writeInputs } from "./review-inputs.ts";
import { installSkill } from "./reviewer.ts";
import { idOf } from "./sets.ts";
import type { EvalPr } from "./sets.types.ts";

/**
 * One pull request, through its own scratch directory under `workDir`. Never throws: a failed read is a `Result` with `got: null` and the reason.
 * @param pr the pull request to evaluate
 * @param dependencies the reads and the reviewer
 * @param options the scratch directory's parent, the reviewer's `model` and `effort`, and the `skillSource` to install
 */
export async function evaluateOne(pr: EvalPr, dependencies: EvalDependencies, options: EvaluateOptions): Promise<Result> {
  try {
    return await reviewPullRequest(pr, dependencies, options);
  } catch (error) {
    return unreadResult(pr, `unread: ${String((error as Error).message).split("\n", 1)[0]}`);
  }
}

async function reviewPullRequest(pr: EvalPr, dependencies: EvalDependencies, options: EvaluateOptions): Promise<Result> {
  const { dir, tree } = scratchOf(pr, options.workDir);
  const inputs = inputsOf(pr, dependencies);
  if (inputs === null) return unreadResult(pr, "unread: the pull request's body names no row it closes");
  const diff = dependencies.readDiff(pr.repo, inputs.pull.baseRefOid, inputs.pull.headRefOid);
  if (diff.trim() === "") return unreadResult(pr, "unread: the diff is empty");
  dependencies.checkout(pr.repo, inputs.pull.headRefOid, tree);
  const skill = join(installSkill(tree, options.skillSource), "SKILL.md");
  const words = pr.asReviewer === true ? { words: reviewerWordsFor(pr, inputs, dependencies) } : {};
  const prompt = reviewPrompt({ ...writeInputs(dir, { pr: inputs.pull, row: inputs.row, diff }), skill, ...words });
  return reviewedAs(pr, dependencies, { cwd: tree, prompt, model: options.model, effort: options.effort });
}

/** The result of `pr` once the reviewer of `dependencies` answered `request`, its reply kept beside the tree. */
async function reviewedAs(pr: EvalPr, dependencies: EvalDependencies, request: ReviewRequest): Promise<Result> {
  const reply = await dependencies.review(request);
  const kept = join(request.cwd, "..", "review.md");
  writeFileSync(kept, reply);
  return resultOf(pr, reply, kept);
}

function scratchOf(pr: EvalPr, workDirectory: string): ScratchPlace {
  const directory = mkdtempSync(join(workDirectory, `${idOf(pr).replaceAll(/[^A-Za-z0-9]/g, "-")}-`));
  const tree = join(directory, "head");
  mkdirSync(tree);
  return { dir: directory, tree };
}

function unreadResult(pr: EvalPr, note: string): Result {
  return { pr, got: null, agreed: false, note, reply: null };
}

function resultOf(pr: EvalPr, reply: string, kept: string): Result {
  const got = verdictOf(reply);
  if (got === null) return { pr, got, agreed: false, note: `no verdict in the reply (kept at ${kept})`, reply };
  return { pr, got, agreed: got === pr.label, note: `kept at ${kept}`, reply };
}
