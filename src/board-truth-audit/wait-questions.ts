/**
 * The wait questions of the board-truth audit: a `parked` row whose wait is already true or whose date has passed, and a `parked` row that names no condition the gate can read.
 */

import { conditionHolds, declaredWaitsOf, waitItemOf } from "../holds/wait-condition.ts";
import { notBeforeDate, notBeforeIso } from "../holds/waiting-condition.ts";
import { ANSWER_PREFIX, BACKLOG_LABEL, NEEDS_CHAIRMAN_LABEL } from "../project/project-vocabulary.ts";
import { QUESTIONS } from "./board-truth-shapes.ts";
import type { BoardFacts, BoardRow, Finding } from "./board-truth-shapes.types.ts";
import type { BoardRowWithBlockers } from "./wait-questions.types.ts";
import { finding, labelsOf } from "./row-readings.ts";

const PARKED_LABEL = "parked";
const PARKED_STATES = Object.freeze([PARKED_LABEL, BACKLOG_LABEL]);

/**
 * @param facts the board's facts
 */
export function waitsTrue(facts: BoardFacts): Finding[] {
  return facts.openRows.flatMap((row) => waitsTrueOf(row, facts));
}

/**
 * @param row the open row
 * @param facts the board's facts
 * @param facts.now the clock, in epoch ms
 * @param facts.waitFacts the wait facts, or `null` when they were not read
 */
function waitsTrueOf(row: BoardRow, { now, waitFacts }: BoardFacts): Finding[] {
  if (labelsOf(row).every((label) => !PARKED_STATES.includes(label))) return [];
  const notBefore = notBeforeDate(row.body ?? null);
  const passed = notBefore !== null && Date.parse(notBeforeIso(notBefore)) <= now ? [finding(row, { question: QUESTIONS.WAIT_TRUE, field: `\`Not-before: ${notBefore}\` line`, detail: `the date has passed, so the row waits on nothing` })] : [];
  const items = waitItemOf({ ...row, labels: labelsOf(row) }, "row");
  const true_ = waitFacts === null ? [] : declaredWaitsOf(items).waits.filter((w) => conditionHolds(w, waitFacts) === true)
    .map((w) => finding(row, { question: QUESTIONS.WAIT_TRUE, field: `\`Waiting-for: ${w.text}\` line`, detail: `the condition is already true, so the row waits on nothing` }));
  return [...passed, ...true_];
}

/**
 * ABSENCE IS NOT PROOF: a row read without its `blockedBy` edges cannot be called condition-less.
 * @param row the row, with its `blockedBy` edges when they were read
 */
export const isBlockersRead = (row: BoardRowWithBlockers): boolean => row.blockedBy !== undefined && row.blockedBy !== null;

/**
 * The parked rows that would be findings on the label and the body alone, and need the edge read to be sure.
 * @param facts the board's facts
 * @param facts.openRows the open rows
 */
export const parkedBare = ({ openRows }: BoardFacts): BoardRow[] => openRows.filter(isParkedWithoutCondition);

/**
 * RULE 1: `parked` REQUIRES A CONDITION THE GATE CAN READ. "Condition" is what the gate means by it: a `Not-before:` line, a `Waiting-for:` line
 * (`declaredWaitsOf`, even one outside the grammar: that is `wait-without-reason`'s defect, not this one), an OPEN native `blockedBy` edge, or an `answer:<session>` label.
 * `needs:chairman` is rule 2's answer (the label plus its brief; whether the brief is well formed is a separate check). A `backlog` row is not asked: the rule is about `parked`.
 * @param row the open row
 */
function isParkedWithoutCondition(row: BoardRow): boolean {
  const labels = labelsOf(row);
  if (!labels.includes(PARKED_LABEL) || labels.includes(NEEDS_CHAIRMAN_LABEL) || labels.some((label) => label.startsWith(ANSWER_PREFIX))) return false;
  const item = waitItemOf({ ...row, labels }, "row");
  return notBeforeDate(row.body ?? null) === null && declaredWaitsOf(item).waits.length === 0 && item.openBlockers === 0;
}

/**
 * @param facts the board's facts
 */
export function parkedWithoutConditions(facts: BoardFacts): Finding[] {
  return parkedBare(facts).filter(isBlockersRead).map((row) => finding(row, { question: QUESTIONS.PARKED_BARE, field: `\`Not-before:\` or \`Waiting-for:\` line`,
    detail: `parked with no \`Not-before:\`, no \`Waiting-for:\`, no open \`blockedBy\` edge and no \`${ANSWER_PREFIX}<session>\`: give it one` }));
}
