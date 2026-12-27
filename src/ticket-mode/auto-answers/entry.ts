// @ts-check
/**
 * module: the entry the board writes into a ticket's `## Decisions` for an automatic answer (HEY-52). It stands under a heading of its own, `## Decisions (automatic answer, <date>)`, so that whatever reads a
 * ticket's Decisions as a person's word can take it out.
 */
import { decisionsOf, linesOf, sectionEnd, span } from "../decisions/ticket-decisions.ts";

/** The name an automatic answer's entry is headed with, in place of a person's. */
export const AUTOMATIC_WHO = "automatic answer";

/** How an automatic entry ranks, as the worker, the planner and the reviewer are told it. */
export const AUTOMATIC_RANK = "An entry headed `automatic answer` is the board's, not a person's: it binds like a decision of the plan, and any entry of a person outranks it, whichever is newer. One that accepts a departure from a plan decision it quotes replaces that decision for the pull request it names.";

const AUTOMATIC_HEADING = new RegExp(String.raw`^#{2,4}\s+decisions\s*\(${AUTOMATIC_WHO}\b`, "i");

/**
 * The sections of `description` that hold the automatic answers: what was already answered. Empty when there are none. PURE.
 * @param description the ticket's description
 */
export function automaticAnswersIn(description: string): string {
  const lines = linesOf(description);
  const kept = automaticLines(lines);
  return lines.filter((_, at) => kept.has(at)).map(({ text }) => text).join("\n");
}

/**
 * `decisionsOf` without the automatic answers: what is read where only a person's, the planner's or the deciding agent's word counts. PURE.
 * @param description the ticket's description
 */
export const decisionsWithoutAutomatic = (description = ""): string | null => decisionsOf(withoutAutomaticAnswers(description));

/**
 * `description` with each automatic answer's section taken out, outside code fences: what is left of its Decisions is a person's, the planner's or the deciding agent's. A description with none is returned as it is. PURE.
 * @param description the ticket's description
 */
export function withoutAutomaticAnswers(description: string): string {
  const lines = linesOf(description);
  const dropped = automaticLines(lines);
  return dropped.size === 0 ? description : lines.filter((_, at) => !dropped.has(at)).map(({ text }) => text).join("\n").trimEnd();
}

/** The indices in `lines` of each automatic answer's section, outside code fences. */
const automaticLines = (lines: ReturnType<typeof linesOf>): ReadonlySet<number> =>
  new Set(lines.flatMap(({ text, fenced }, at) => (!fenced && AUTOMATIC_HEADING.test(text) ? span(at, sectionEnd(lines, at, text.indexOf(" "))) : [])));
