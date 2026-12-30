/** The rows that are waiting for a session to take them. */
import { answerOf, isIssueAnswer, labelName } from "../stall.ts";
import { asArray } from "./as-array.ts";
import type { LabelledItem, Repository } from "./repository.types.ts";
import type { WaitingRow } from "./waiting-rows.types.ts";

/** Rows carrying one of these are not waiting for a session: held, blocked, or waiting on somebody's answer. */
const NOT_WAITING = /^(blocked|hold(:.*)?|answer:.*)$/;

/**
 * The rows waiting for a session to take them: `ready` and open, no hold on them, and not a pull request (the issues listing returns both). It approximates
 * the gate's own order list, which this file may not call, so a row held by a `Not-before` date still counts.
 * @param options the GitHub reads and the repository
 * @param options.github the GitHub reads
 * @param options.repo the repository the rows are in
 */
export async function readWaitingRows({ github, repo }: Repository): Promise<WaitingRow[]> {
  const issues = asArray(await github.api(`repos/${repo}/issues?labels=ready&state=open&per_page=100`), "issues").map((issue) => answerOf(issue, isIssueAnswer));
  const isHeld = (issue: LabelledItem) => asArray(issue.labels, "labels").some((label) => NOT_WAITING.test(labelName(label)));
  return issues.filter((issue) => issue.pull_request === undefined && !isHeld(issue)).map((issue) => ({ number: issue.number }));
}
