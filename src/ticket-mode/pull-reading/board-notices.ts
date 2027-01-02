// @ts-check
/**
 * Which comments on a pull request are a robot's or a board's notice that asks for nothing (HEY-327). Judged by the text and not the author: the same accounts also post comments that do ask for something. Asked of comments only, never of a
 * review that requests changes. PURE: it imports nothing.
 *
 * @module
 */

/** The first words of the board's own record (`src/work-gate/`). */
const BOARD_RECORD = "**work-gate, ";

/** The marker of the comment that says why a pull request is not armed (`src/pulls/arm-pr.ts`, `src/pulls/cross-repository-red.ts`). */
const NOT_ARMED = "<!-- arm-refused:";

/** The marker of the board's comment that says why it holds a pull request (`held-pulls/notice.ts`, HEY-679). */
export const BOARD_HOLD_NOTICE = "<!-- board-hold -->";

const LEADING_HTML_COMMENTS = /^(?:<!--[\s\S]*?-->\s*)*/;

/** Markdown marks other than a quote's, since quoted words are another's, a label of at most 40 characters that holds no sentence, then `(non-blocking)` and a colon. */
const NON_BLOCKING_LABEL = /^[\s#*_~`-]*[^\n.,;:!?()>]{0,40}\(non-blocking\)[*_~`]*:/i;

/** Whether the comment `text` is a notice: the board's own record, a "Not armed" comment, why the board holds the pull request, or one whose opening label says it is non-blocking. */
export function isNotice(text: string): boolean {
  const words = text.trim();
  if (words.startsWith(BOARD_RECORD) || words.startsWith(NOT_ARMED) || words.startsWith(BOARD_HOLD_NOTICE)) return true;
  return NON_BLOCKING_LABEL.test(words.replace(LEADING_HTML_COMMENTS, ""));
}
