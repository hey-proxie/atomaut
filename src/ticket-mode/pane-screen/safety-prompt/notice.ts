/** module: Claude Code's notice that it will block a request by itself, taken out of a dialog's lines, and the question of a permission dialog */
import type { TakenNotice } from "../safety-prompt.types.ts";

export const QUESTION = /^Do you want to\b/;

/** The line 2.1.310 adds to a dialog that has sat a while ("automatically deny"), and 2.1.337 ("automatically block", A11-509): it is neither the command nor the warning. */
const AUTO_DENY_NOTICE = /^⚠.*?automatically (?:deny|block)/i;
/** The words the notice ends with, in both wordings: a narrow pane wraps it over several lines. */
const NOTICE_END = /unattended session\b/i;
/** The most lines a narrow pane wraps the notice into. */
const NOTICE_LINES = 4;
/** The time the notice names, as `M:SS`. */
const NOTICE_TIME = /\bin (\d+):(\d{2})\b/;
/** The time a notice whose own cannot be read counts as: the longest one seen. */
const UNREAD_NOTICE_MS = 2 * 60_000;

/**
 * `lines` without Claude Code's notice that it will block the request by itself, and the time that notice names, when there is one: the last, nearest the question. PURE.
 * @param lines the lines to read
 */
export function takeNotice(lines: readonly string[]): TakenNotice {
  const at = lines.findLastIndex((_line, from) => noticeAt(lines, from) !== null);
  const notice = at === -1 ? null : noticeAt(lines, at);
  if (notice === null) return { rest: [...lines] };
  return { rest: [...lines.slice(0, at), ...lines.slice(at + notice.length)], blocksInMs: timeNamed(notice.join(" ")) };
}

/**
 * The lines of the notice that starts at `lines[at]`, or null when none does: up to its last words, or a line that is not its own. PURE.
 * @param lines the lines to read
 * @param at where the notice would start
 */
function noticeAt(lines: readonly string[], at: number): string[] | null {
  if (!lines[at].startsWith("⚠")) return null;
  const notice = [lines[at]];
  const below = lines.slice(at + 1, at + NOTICE_LINES);
  for (const line of below) {
    if (NOTICE_END.test(notice.join(" ")) || isPastNotice(line)) break;
    notice.push(line);
  }
  return AUTO_DENY_NOTICE.test(notice.join(" ")) ? notice : null;
}

/** Whether `line` cannot be the wrapped rest of a notice: blank, another warning, or the question. PURE. */
const isPastNotice = (line: string): boolean => line === "" || line.startsWith("⚠") || QUESTION.test(line);

/** The time the text of a `notice` names, in milliseconds. PURE. */
function timeNamed(notice: string): number {
  const named = NOTICE_TIME.exec(notice);
  return named === null ? UNREAD_NOTICE_MS : (Number(named[1]) * 60 + Number(named[2])) * 1000;
}
