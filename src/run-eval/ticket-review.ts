/** The reviewer's offline verdict on what a worker changed. */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { PromptFields, ReviewIn, ReviewOutcome } from "../readings/run-eval.types.ts";
import { verdictOf } from "../review/review-eval/reply-verdict.ts";
import { installSkill, REVIEWER_EFFORT, REVIEWER_MODEL } from "../review/review-eval/reviewer.ts";
import { PULL_BODY_FILE } from "./sandbox.ts";

/**
 * The reviewer's verdict on the worker's diff, or null with the reason.
 * @param review what the reviewer is asked with: the eval's dependencies, the ticket's folder, the worker's tree and its diff
 */
export async function reviewOf(review: ReviewIn): Promise<ReviewOutcome> {
  const { deps, place, tree, diff } = review;
  if (diff.trim() === "") return { verdict: null, note: "no review: the worker changed nothing" };
  const diffFile = join(place.dir, "worker.patch");
  writeFileSync(diffFile, diff);
  const pullBody = join(place.record, PULL_BODY_FILE);
  installSkill(tree);
  const reply = await deps.review({ cwd: tree, prompt: ticketReviewPrompt({ ticket: join(place.dir, "ticket.md"), diff: diffFile, pullRequest: existsSync(pullBody) ? pullBody : null }), model: REVIEWER_MODEL, effort: REVIEWER_EFFORT });
  writeFileSync(join(place.dir, "review.md"), reply);
  const verdict = verdictOf(reply);
  return verdict === null ? { verdict, note: `no verdict in the review (kept at ${join(place.dir, "review.md")})` } : { verdict };
}

/**
 * The prompt the reviewer is given: `review-eval.ts`'s ask, with the ticket as the spec and the worker's pull request when it opened one. It states no expected verdict. PURE.
 * @param fields the file of the ticket, the file of the diff, and the file of the pull request's body or null
 */
export function ticketReviewPrompt(fields: PromptFields): string {
  const { ticket, diff, pullRequest } = fields;
  return [
    "Review a pull request with the `row-review` skill. This is an OFFLINE evaluation: post nothing, run no `gh` command and change nothing.",
    `- The ticket it is for (its acceptance criteria and Decisions are the spec): ${ticket}`,
    pullRequest === null ? "- No pull request body was written; judge the diff against the ticket." : `- The pull request (title and body): ${pullRequest}`,
    `- The diff, base to the worker's tree: ${diff}`,
    "- The worker's tree is the current directory, read-only: search it with `git grep` or `grep -rn`.",
    "No check was run for you; read the tests the change adds or relies on.",
    "Finish with one last line, exactly `VERDICT: convinced` or `VERDICT: not convinced`, and nothing after it.",
  ].join("\n");
}
