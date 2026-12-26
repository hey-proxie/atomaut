// @ts-check
/**
 * `close_pr` closes nothing a person has not decided to close, so only persons and the board's answer routes write Decisions: the ticket hook keeps runs out of them.
 */
import { decisionsOf, linesOf } from "../decisions/ticket-decisions.ts";
import { withoutAutomaticAnswers } from "../auto-answers/entry.ts";
import type { ClosingPull } from "./pull-close-decision.types.ts";

const CLOSE_WORD = /\bclos(?:e|es|ed|ing)\b/i;

/** `text` with every character a regular expression reads as syntax escaped. PURE. */
const escaped = (text: string): string => RegExp.escape(text);

/**
 * The first line of `description`'s Decisions that names `pull` and says to close it, trimmed, or null when none does. Only the Decisions are read (`decisionsOf`), and a line a code fence holds is not, nor an automatic answer, which no person gave. PURE. The board asks this before it reads the pull request's work or writes anything.
 * @param description the ticket's description, which holds its Decisions
 * @param pull the pull request the decision must name
 */
export function closeDecisionOf(description: string | null, pull: ClosingPull): string | null {
  const decisions = decisionsOf(withoutAutomaticAnswers(description ?? ""));
  if (decisions === null) return null;
  const names = namesOf(pull);
  return linesOf(decisions).find(({ text, fenced }) => !fenced && names.test(text) && CLOSE_WORD.test(text))?.text.trim() ?? null;
}

/**
 * The ways a line names `pull`: its address, `owner/repo#n` and `repo#n`, each whole: not inside a longer name (`other/repo#n` names another repository's pull request) and not followed by a digit (`#57` is not `#5740`). In any case,
 * as GitHub's names are. PURE.
 * @param pull the pull request
 */
function namesOf(pull: ClosingPull): RegExp {
  const name = pull.repository.slice(pull.repository.indexOf("/") + 1);
  const forms = [escaped(pull.url.replace(/\/$/, "")), `${escaped(pull.repository)}#${pull.number}`, `${escaped(name)}#${pull.number}`];
  return new RegExp(String.raw`(?<![\w./-])(?:${forms.join("|")})(?![\d\w])`, "i");
}
