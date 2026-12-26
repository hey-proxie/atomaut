/**
 * The merged-pull-request question of the board-truth audit: an open row that a merged pull request says it closes, settled or merged just now.
 */

import { MERGE_GRACE_MS, QUESTIONS } from "./board-truth-shapes.ts";
import type { BoardFacts, Finding, MergedPr } from "./board-truth-shapes.types.ts";
import type { MergedClosers } from "./merged-pr-questions.types.ts";
import { closedRefsOf, finding } from "./row-readings.ts";

/**
 * @param prs the merged pull requests
 * @param repository the tracker's `owner/name`
 * @returns row number to the PR that says it closes it: an unqualified `Closes #n` always, a qualified one only when it names `repo`
 */
const closersOf = (prs: MergedPr[], repository: string | undefined): Map<number, number> => new Map(prs.flatMap((pr) => closedRefsOf(pr.body)
  .filter((ref) => ref.repo === null || ref.repo === repository?.toLowerCase())
  .map((ref) => [ref.number, pr.number])));

/**
 * @param facts the board's facts
 */
export function closersMerged(facts: BoardFacts): Finding[] {
  const { settled } = mergedClosers(facts);
  return facts.openRows.filter((row) => settled.has(row.number)).map((row) => finding(row, { question: QUESTIONS.CLOSER_MERGED, field: "state (open)",
    detail: `merged PR #${settled.get(row.number)} says \`Closes #${row.number}\`` }));
}

/**
 * The open rows a merged PR closes, split by how long ago it merged: a row ANY settled PR closes is a disagreement, and one only a just-merged PR closes is `merging`.
 * @param facts the board's facts
 * @param facts.openRows the open rows
 * @param facts.mergedPrs the merged pull requests, `null` when they were not read
 * @param facts.now the clock, in epoch ms
 * @param facts.repo the tracker's `owner/name`
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- mergedPrs may be null (a read that failed), which a destructuring default would not replace
export function mergedClosers({ openRows, mergedPrs, now, repo }: BoardFacts): MergedClosers {
  const prs = mergedPrs ?? [];
  const settled = closersOf(prs.filter((pr) => !justMerged(pr, now)), repo);
  const recent = closersOf(prs.filter((pr) => justMerged(pr, now)), repo);
  return { settled, merging: openRows.filter((row) => !settled.has(row.number) && recent.has(row.number)) };
}

/**
 * ABSENCE IS NOT PROOF: a `mergedAt` that is missing or does not parse is NOT "just merged", so a read that omitted it judges the row and never hides it. The age is read as a
 * distance (as `isBeingFiled` does), so a host clock a few seconds behind GitHub's does not turn a fresh merge into a finding.
 * @param pr the merged pull request
 * @param now the clock, in epoch ms
 */
function justMerged(pr: MergedPr, now: number) {
  const merged = Date.parse(pr.mergedAt ?? "");
  return Number.isFinite(merged) && Math.abs(now - merged) < MERGE_GRACE_MS;
}
