import { waitingOn, todayIso } from "../../holds/waiting-condition.ts";
import { subjectMention, subjectRef } from "../../review/review-attribution.ts";
import { NEEDS_CHAIRMAN_LABEL as CHAIRMAN_LABEL } from "../../project/project-vocabulary.ts";
import { MAX_ROW_ORDERS_PER_TICK, PARKED_LABEL, labelsOf } from "../vocabulary.ts";
import type { BlockingOrder } from "../../blocking-impact/gate-orders.types.ts";
import type { OpenEpic } from "../rows-epics.types.ts";

/**
 * One order per unfiled epic, oldest first, capped.
 *
 * One order per epic, not one order naming every epic: a causeKey built from the count is re-minted whenever an unrelated epic is filed, so a judgment already made gets re-litigated on someone else's progress. `causeKey` names the epic, so an unchanged epic is an unchanged question and its judgment window holds.
 * @param epics the open epics
 * @param readyRows the rows an engineer can claim now; while there are any, an unfiled epic is a priority call and no order is made
 */
export function epicOrders(epics: any[], readyRows: any[]): BlockingOrder[] {
  if (readyRows.length > 0) return [];
  const unfiled = unfiledEpics(epics);
  return unfiled.slice(0, MAX_ROW_ORDERS_PER_TICK).map(unfiledEpicOrder);
}

function unfiledEpicOrder(epic: any) {
  return {
    session: "product-manager",
    cause: "epic-unfiled",
    subject: `epic-${subjectRef(epic.repoKey, epic.number)}`,
    discriminator: subjectRef(epic.repoKey, epic.number),
    prompt: unfiledEpicPrompt(epic),
    causeKey: `product-manager/epic-unfiled/epic-${subjectRef(epic.repoKey, epic.number)}`,
  };
}

const UNFILED_EPIC_SPLIT = "SUB-ISSUES. An epic with no children is not a container -- it is work nobody has filed, and it "
  + "is invisible to every other cause because `epic` means NOT PICKABLE.\n"
  + "Split it into rows an engineer can claim (a Region, an Acceptance, a done-when), using ";

const UNFILED_EPIC_RULES = " so the link is DATA rather than prose. An epic "
  + "waiting on a decision or a release is correctly whole: say so on it and move on -- leaving it "
  + "whole and recording why is a valid answer, and READ ITS OWN RECENT COMMENTS FIRST -- a durable "
  + "reason recorded there stands until something about this epic itself changes, not just until the "
  + "next unrelated epic gets filed.\n"
  + "PREFER THE ONES THE FLEET CAN ALREADY SERVE. The fleet is the org's scarcest resource and it "
  + "sits idle when capture work is unfiled; a `fleet-gated` epic is where the idle capacity is.";

function unfiledEpicPrompt(epic: Parameters<typeof unfiledEpicOrder>[0]): string {
  return `NOTHING IS READY AND ${subjectMention(epic)}${epic.title ? ` (${epic.title})` : ""} IS AN OPEN EPIC WITH NO `
    + UNFILED_EPIC_SPLIT
    + `\`gh issue edit <child> --parent ${epic.number}\``
    + UNFILED_EPIC_RULES;
}

/**
 * An epic with no children is not a container: it is work nobody has filed. An engineer cannot claim a container, so `epic` rightly marks it not pickable, but nothing else asked whether anyone had turned it into rows.
 *
 * Owned by `product-manager`, because filing is their lane, and breaking an epic down is filing. A judgment cause, because some epics genuinely should not be split yet, and "split none and record why" is a valid answer. A start cause, so a drain withholds it: splitting an epic manufactures new work, which is what a drain window exists to stop.
 *
 * An epic that is waiting is not unfiled, it is waiting, so the `waitingOn` filter keeps a correctly recorded blocker from being asked again. Parked and needs-chairman epics are waits that `waitingOn` does not read; they are dropped here rather than in `waitingOn`, which every reader of that function would inherit. Removing the label puts the epic back, so the lift clears itself.
 * @param epics the epics, with their sub-issue counts, blockers and labels
 * @param today the day a waiting condition is judged against; today by default
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a real input here (the open list was not read), and a default parameter covers only undefined
export function unfiledEpics(epics: OpenEpic[] | null, today: string = todayIso()) {
  return (epics ?? [])
    .filter((epic) => (epic?.subIssuesSummary?.total ?? 0) === 0)
    .filter((epic) => waitingOn(epic, today) === null)
    .filter((epic) => labelsOf(epic).every((n: string) => !(n === PARKED_LABEL || n === CHAIRMAN_LABEL)));
}

/**
 * One order per finished epic, capped and keyed per epic, so a judgment already made is not re-litigated on someone else's progress.
 *
 * It fires whatever is ready, not only on an empty shelf: a finished epic is a false row on the board on every tick it sits open, and the chairman reads the board when the queue is not dry.
 *
 * The order names what is left, the epic's own done-when lines beside the children count, so the answer is to each done-when and not only "are the children closed". It is still an ask.
 * @param epics the open epics
 */
export function finishedEpicOrders(epics: any[]): BlockingOrder[] {
  return finishedEpics(epics).slice(0, MAX_ROW_ORDERS_PER_TICK).map(finishedEpicOrder);
}

function finishedEpicOrder(epic: any) {
  return {
    session: "product-manager",
    cause: "epic-finished",
    subject: `epic-${subjectRef(epic.repoKey, epic.number)}`,
    discriminator: subjectRef(epic.repoKey, epic.number),
    prompt: finishedEpicPrompt(epic),
    causeKey: `product-manager/epic-finished/epic-${subjectRef(epic.repoKey, epic.number)}`,
  };
}

const FINISHED_EPIC_ASK = "TWO ANSWERS, AND THE ORDER DOES NOT PRESUME WHICH. Either the line of work is FINISHED -- close "
  + "the epic -- or the next tranche of children has simply never been filed, which is the more "
  + "valuable answer because it is unfiled WORK, invisible to every other cause since `epic` means "
  + "NOT PICKABLE. File those rows (a Region, an Acceptance, a done-when) with ";

const FINISHED_EPIC_ANSWERS = ".\n"
  + "WHY THIS IS NOT BOOKKEEPING: a finished epic left open is counted as backlog by everything that "
  + "counts backlog, so the backlog reads deeper than it is -- which is how the org runs out of "
  + "work without anyone noticing.\n"
  + "RECORD THE ANSWER ON THE EPIC either way, and READ ITS OWN RECENT COMMENTS FIRST: a durable "
  + "reason recorded there stands until something about THIS epic changes.";

function finishedEpicPrompt(epic: Parameters<typeof finishedEpicOrder>[0]): string {
  return `${subjectMention(epic)}${epic.title ? ` (${epic.title})` : ""} IS AN OPEN EPIC WHOSE EVERY CHILD IS CLOSED `
    + `(${epic?.subIssuesSummary?.completed ?? 0} of ${epic?.subIssuesSummary?.total ?? 0}).\n`
    + doneWhenNote(epic.body)
    + FINISHED_EPIC_ASK
    + `\`gh issue edit <child> --parent ${epic.number}\``
    + FINISHED_EPIC_ANSWERS;
}

/**
 * Epics whose every child is closed: finished work still sitting in the backlog, which makes the backlog read deeper than it is and hides that the org has run out of work.
 *
 * The order asks, it does not assert. Every child closed does not prove the epic is done: it equally means the next tranche has not been filed yet, which is the more valuable answer. Both outcomes are recorded on the epic, so the next reader inherits the judgment rather than re-deriving it.
 *
 * A waiting epic is waiting, not finished, so it is filtered the way `unfiledEpics` filters it.
 * @param epics the open epics, with their sub-issue counts and labels
 * @param today the day a waiting condition is judged against; today by default
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a real input here (the open list was not read), and a default parameter covers only undefined
export function finishedEpics(epics: any[] | null, today: string = todayIso()) {
  return (epics ?? [])
    .filter((epic) => {
      const total = epic?.subIssuesSummary?.total ?? 0;
      return total > 0 && (epic?.subIssuesSummary?.completed ?? 0) === total;
    })
    .filter((epic) => waitingOn(epic, today) === null);
}

/** The label `epic` carries: a container, NOT PICKABLE (it is in `NOT_PICKABLE`). */
export const EPIC_LABEL = "epic";

/**
 * The open epics, out of the all-open list the tick already holds, so no call of its own. `epic` means NOT PICKABLE, so an epic is never in the Ready list and this is the only place the gate sees one.
 *
 * `subIssuesSummary` AND NOT `blocking`: GitHub has both, and they mean different things. `blocking` is a dependency edge; sub-issues are PARENTHOOD, which is what "has this epic been broken down" asks. Using the wrong one would read an epic that blocks nothing and parents nothing as filed.
 * @param openRows every open row the tick holds
 */
export function epicRowsOf(openRows: any[]) {
  return openRows.filter((r) => labelsOf(r).includes(EPIC_LABEL));
}

/** The longest a quoted `## Done-when` may run: the order quotes the epic's own words, and an epic's section can be a page. */
const DONE_WHEN_MAX_LINES = 12;

const DONE_WHEN_MAX_LINE_CHARS = 400;

/**
 * The part of a finished-epic order that says what is LEFT: the epic's done-when, to be answered line by line. An epic with
 * no such section says so, because "nothing to check against" is itself a finding for the reader.
 * @param body the epic's body text, or `null` when it has none
 */
function doneWhenNote(body: string | null | undefined) {
  const lines = doneWhenLines(body);
  if (lines.length === 0) {
    return "THIS EPIC HAS NO `## Done-when` SECTION, so there is nothing recorded to check the closed children against.\n";
  }
  return "ITS OWN DONE-WHEN -- answer EACH line (met, or what is left), not only \"are the children closed\":\n"
    + `${lines.map((line) => `  > ${line}`).join("\n")}\n`;
}

/**
 * The lines of an epic body's `## Done-when` section, up to the next heading. Fenced-code delimiters and blank lines are dropped;
 * the rest is quoted as written, capped so one long epic cannot flood the order. `[]` when the body has no such section.
 * @param body the epic's body text, or `null` when it has none
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a real answer here ("the body has none"), and a default parameter covers only undefined
export function doneWhenLines(body: string | null | undefined): string[] {
  const lines = String(body ?? "").split(/\r\n|\r|\n/);
  const start = lines.findIndex((line) => /^\s*#{1,6}\s+done[- ]when\b/i.test(line));
  if (start === -1) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^\s*#{1,6}\s/.test(line));
  return (end === -1 ? rest : rest.slice(0, end))
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("```"))
    .slice(0, DONE_WHEN_MAX_LINES)
    .map((line) => (line.length > DONE_WHEN_MAX_LINE_CHARS ? `${line.slice(0, DONE_WHEN_MAX_LINE_CHARS)}...` : line));
}
