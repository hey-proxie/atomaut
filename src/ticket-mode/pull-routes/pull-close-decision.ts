// @ts-check
/**
 * `close_pr` closes nothing a person has not decided to close, so only persons and the board's answer routes write Decisions: the ticket hook keeps runs out of them.
 */
import { decisionsOf, linesOf } from "../decisions/ticket-decisions.ts";

/** The pull request a decision has to name: its address, its repository (`owner/name`) and its number. */
export type ClosingPull = Readonly<{ url: string; repository: string; number: number }>;

const CLOSE_WORD = /\bclos(?:e|es|ed|ing)\b/i;

/** `text` with every character a regular expression reads as syntax escaped. PURE. */
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/**
 * The first line of `description`'s Decisions that names `pull` and says to close it, trimmed, or null when none does. Only the Decisions are read (`decisionsOf`), and a line a code fence holds is not. PURE. The board asks this before it reads the pull request's work or writes anything.
 * @param description the ticket's description, which holds its Decisions
 * @param pull the pull request the decision must name
 */
export function closeDecisionOf(description: string | null | undefined, pull: ClosingPull): string | null {
  const decisions = decisionsOf(description);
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
  return new RegExp(`(?<![\\w./-])(?:${forms.join("|")})(?![\\d\\w])`, "i");
}
