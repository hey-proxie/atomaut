/**
 * The epic questions of the board-truth audit: an epic whose children are all closed though a wait still holds it, and a closed child that is not a build row and carries no chairman ruling.
 */

import { conditionHolds, declaredWaitsOf, waitItemOf } from "../holds/wait-condition.ts";
import { notBeforeDate, notBeforeIso } from "../holds/waiting-condition.ts";
import { CHILD_QUESTIONS, QUESTIONS } from "./board-truth-shapes.ts";
import type { BoardFacts, BoardRow, Finding } from "./board-truth-shapes.types.ts";
import { isEpicAllClosed, finding, labelsOf, nonBuildKindOf, rulingUrlsOf } from "./row-readings.ts";

/**
 * @param facts the board's facts
 */
export function epicsDone(facts: BoardFacts): Finding[] {
  return facts.openRows.filter((row) => isEpicAllClosed(row) && !isEpicHeldByWait(row, facts)).map((row) => finding(row, { question: QUESTIONS.EPIC_DONE, field: "state (open)",
    detail: `an epic whose ${row.subIssuesSummary?.completed} of ${row.subIssuesSummary?.total} children are closed` }));
}

/**
 * AN EPIC A WAIT STILL HOLDS IS NOT DONE, whatever its children say: its owner left it open for a `Not-before:` or `Waiting-for:` line that was not yet true.
 * `epicsDone` reads only the sub-issue count, so nothing reads a comment that says more children are coming; the line is the DATA. The parser is `waitsTrueOf`'s, and this is its mirror:
 * when the wait comes true the epic is flagged again. A condition that cannot be read is NOT held, so it still flags and is never silence.
 * @param row the open epic
 * @param facts the board's facts, for the clock and the wait reads
 * @param facts.now the clock, in epoch ms
 * @param facts.waitFacts the wait facts, or `null` when they were not read
 */
function isEpicHeldByWait(row: BoardRow, { now, waitFacts }: BoardFacts): boolean {
  const notBefore = notBeforeDate(row.body ?? null);
  if (notBefore !== null && Date.parse(notBeforeIso(notBefore)) > now) return true;
  const waits = declaredWaitsOf(waitItemOf({ ...row, labels: labelsOf(row) }, "row")).waits;
  return waitFacts !== null && waits.some((w) => conditionHolds(w, waitFacts) === false);
}

const CHAIRMAN_LOGIN = "DanBeckDev";

/**
 * A child is ruled when one of its `Chairman-ruling:` URLs was posted by the chairman.
 * @param child the closed child row
 * @param rulings the login that posted each ruling URL, by URL, `null` when it is not a comment's own
 */
const isRulingHolding = (child: BoardRow, rulings: Record<string, string | null>): boolean => rulingUrlsOf(child.body).some((url) => rulings[url] === CHAIRMAN_LOGIN);

/**
 * @param epic the open epic
 * @param child the closed child
 * @param kind what the child is, as `nonBuildKindOf` names it
 * @returns the brief's lines, one line for the table
 */
const outcomeBrief = (epic: BoardRow, child: BoardRow, kind: string): string => `closed #${child.number} "${child.title}" is ${kind} with no chairman ruling on it, and epic #${epic.number}`
  + ` has all of its children closed. BRIEF for the chairman: epic #${epic.number}'s outcome may have closed by being redefined into ${kind}, not by shipped work.`
  + " What is happening: the children are all closed and none of the closed ones is a build. The ask: rule whether the outcome is met, and say so in a comment with a Chairman-ruling: line on"
  + ` #${child.number}. Why only him: only the chairman rules that an outcome is met.`;

/**
 * THE OUTCOME QUESTION, over the facts `readEpicChildren` built: each open epic whose children are all closed, and each closed child of it that is not a build row and carries no ruling
 * the chairman posted. An absent `epicChildren` is asked of nobody (`askAll` does not run it); a `null` one answers nothing, and its question is named unread.
 * @param facts the board's facts
 * @param facts.openRows the open rows, each asked as an epic
 * @param facts.epicChildren the closed children of each open epic, or `null` when they could not be read
 */
export function outcomesClosedByNonBuild({ openRows, epicChildren }: BoardFacts): Finding[] {
  if (!epicChildren) return [];
  return openRows.flatMap((epic) => (epicChildren.byEpic[epic.number] ?? []).flatMap((child) => {
    const kind = nonBuildKindOf(child);
    return kind === null || isRulingHolding(child, epicChildren.rulings) ? [] : [finding(epic, { question: CHILD_QUESTIONS.OUTCOME_CLOSED, field: `\`Chairman-ruling:\` line on #${child.number}`, detail: outcomeBrief(epic, child, kind) })];
  }));
}
