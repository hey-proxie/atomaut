// @ts-check
/** What a close writes: the carry-over in the ticket's Decisions and the comment on the pull request. */

import type { ClosedWork } from "../../../plugins/contracts/code-host/pull-reads.types.ts";
import { ANSWER_CHARS } from "../../pool/pool-answer/answer-refusals.ts";
import type { PullRef } from "../index.types.ts";
import type { CloseSaid } from "../pull-route.types.ts";
import type { ShownCounts } from "./close-words.types.ts";

/** The most characters of the decision line a close's comment quotes, and of a commit's subject in a carry-over. */
const QUOTED_CHARS = 300;

const SUBJECT_CHARS = 120;

/** The first `shown` of `items` joined by `separator`, with `and k more` for the rest. PURE. */
const listed = (items: readonly string[], shown: number, separator: string): string =>
  [...items.slice(0, shown), ...(shown < items.length ? [`and ${items.length - shown} more`] : [])].join(separator);

const short = (sha: string): string => sha.slice(0, 7);

const subjectOf = (subject: string): string => (subject.length > SUBJECT_CHARS ? `${subject.slice(0, SUBJECT_CHARS - 1)}…` : subject);

/**
 * The carry-over recorded in the ticket's Decisions before the close: the commits and files only the branch has, with the compare link by SHA, which outlives the branch and holds every item. Within {@link ANSWER_CHARS}: lists that do not
 * fit are cut by whole items, files first, then commits, each cut saying `and k more`. PURE.
 * @param work what only the branch holds, as the code host read it
 * @param pull the pull request being closed
 */
export function carryOverText(work: ClosedWork, pull: PullRef): string {
  const shown = { commits: work.commits.length, files: work.files.length };
  let text = carryOverWith(work, pull, shown);
  while (text.length > ANSWER_CHARS && isCuttable(shown)) {
    if (shown.files > 0) shown.files -= 1;
    else shown.commits -= 1;
    text = carryOverWith(work, pull, shown);
  }
  return text;
}

/**
 * Whether the carry-over still has whole items to cut: it lists files, or it lists commits. PURE.
 * @param shown the items the carry-over text still lists
 * @returns whether there is an item to cut
 */
function isCuttable(shown: ShownCounts): boolean {
  return shown.files > 0 || shown.commits > 0;
}

/**
 * The carry-over with the first `commits` commits and `files` files listed. PURE.
 * @param work what only the branch holds, as the code host read it
 * @param pull the pull request being closed
 * @param shown how many commits and files the text lists
 */
function carryOverWith(work: ClosedWork, pull: PullRef, shown: ShownCounts): string {
  const opening = `Closing ${pull.url} unmerged.`;
  if (work.commits.length === 0) return `${opening} Carry-over: none, every commit is on \`${work.base}\`. The branch \`${work.branch}\` is left in place.`;
  const compare = `Compare: https://github.com/${pull.repository}/compare/${work.base}...${work.head}.`;
  const commits = listed(work.commits.map(({ sha, subject }) => `${short(sha)} ${subjectOf(subject)}`), shown.commits, "; ");
  const part = work.filesComplete ? "" : " (the host listed part of the files)";
  return `${opening} Carry-over, the work only its branch \`${work.branch}\` has over \`${work.base}\` at ${short(work.head)}: ${work.commits.length} commits (${commits}) changing ${work.files.length} files (${listed(work.files, shown.files, ", ")})${part}. ${compare} The branch is left in place.`;
}

/**
 * The comment the pull request is closed with: the decision it was closed by, where its work went, and that its branch is left. PURE.
 * @param said the ticket's key, the decision line, the heading of the carry-over, the work, and the successor pull request when there is one
 */
export function closeComment(said: CloseSaid): string {
  const { key, decision, heading, work, successor } = said;
  const continues = successor === null ? "" : `, and continues in ${successor.url}`;
  return `Closed unmerged by atomaut, as decided in ${key}: "${quotedDecision(decision)}". The work only this branch held (${work.commits.length} commits, ${work.files.length} files) is carried over in ${key}'s Decisions under "${heading}"${continues}. `
    + `The branch \`${work.branch}\` is left in place.`;
}

/**
 * The decision line as a comment quotes it: its bullet and label dropped, one line, at most {@link QUOTED_CHARS} characters. PURE.
 * @param line the decision line, as the ticket's Decisions holds it
 */
function quotedDecision(line: string): string {
  const said = line.replace(/^[*-]\s+(?:\*\*Decision:\*\*\s*)?/, "").trim();
  return said.length > QUOTED_CHARS ? `${said.slice(0, QUOTED_CHARS - 1)}…` : said;
}
