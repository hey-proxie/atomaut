// @ts-check
import type { ReviewBrief, ReviewStep } from "../../../src/plugins/contracts/reviewer.types.ts";
import { stepWords } from "./plan-step.ts";
import { cut, PLAN_LIMIT } from "./quoted-text.ts";

/** The most of the ticket's contract the prompt quotes: its Done-when and its Acceptance (HEY-302), so twice a section's room, or a long Done-when would cut the Acceptance off. */
const CONTRACT_LIMIT = 2 * PLAN_LIMIT;

/** What the reviewer is told when it is given no Done-when: the pool holds no ticket for the pull request (one a person opened, or a run since removed), or the ticket has no such section. */
export const NO_TICKET_LINE = "The board gave no Done-when for this pull request, so the pull request body and its `.acceptance/` file are the only copy of the contract you have.";

/**
 * The contract the reviewer holds the pull request to: the ticket's Done-when when the pool has it, else the line that says there is none. For a step of a plan (A11-175) the step comes first, and the
 * Done-when is headed as the last step's: the ticket's whole-ticket lines are met by step `of` of `of`, so this step is not blocked on one, unless the step makes it harder to meet.
 * @param brief the ticket's Done-when and the step, when the plan has one
 * @param brief.doneWhen the ticket's Done-when, or null when the pool has none
 * @param brief.step the plan step under review, when there is one
 */
export function contractWords({ doneWhen, step }: Pick<ReviewBrief, "doneWhen" | "step">): string {
  if (step === undefined) return doneWhen === null ? NO_TICKET_LINE : `The ticket's Done-when, as the ticket states it:\n\n${cut(doneWhen, CONTRACT_LIMIT)}`;
  return `${stepWords(step)}\n\n${doneWhen === null ? NO_TICKET_LINE : stepDoneWhenWords(doneWhen, step)}`;
}

/**
 * The ticket's Done-when, `doneWhen`, under a step of `of` (A11-175): the last step's to meet, or for one `part` of a step (HEY-323), which may be of the last step, the closing pull request's.
 * @param doneWhen the ticket's Done-when
 * @param reviewed the step the Done-when is quoted under
 * @param reviewed.of the number of steps in the plan
 * @param reviewed.part whether the pull request is one part of the step
 */
function stepDoneWhenWords(doneWhen: string, { of, part }: ReviewStep): string {
  const quoted = cut(doneWhen, CONTRACT_LIMIT);
  return part === true
    ? `The ticket's Done-when, as the ticket states it:\n\n${quoted}\n\n`
      + "It is owed by the pull request that closes the ticket and not by this one. Do not block this part on one of its lines, unless this pull request makes that line harder to meet."
    : `The ticket's Done-when, for the last step (step ${of} of ${of}), as the ticket states it:\n\n${quoted}\n\n`
      + "Do not block this step on a whole-ticket line that only the last step can meet, unless this step makes that line harder to meet.";
}
