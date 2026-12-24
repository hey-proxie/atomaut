// @ts-check
/** module: the first error line of a failed CI job's log, which the org-health release reading and the board's failed-release item (HEY-303) both quote */
const LOG_STAMP = /^\uFEFF?\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/;
const ANSI = /\u001b\[[0-9;]*m/g;
const STEP_GROUP = "##[group]";
const STEP_END = "##[endgroup]";
const STEP_ERROR = "##[error]";
/** What makes a line of a failing step an ERROR line: pnpm's `ERR_*` and npm's `ERR!`, the word `error`, and git's `fatal:`. */
const ERROR_LINE = /\bERR_|\berr(?:or)?\b|\bfatal\b/i;
const ERROR_LINE_CHARS = 240;

/** What a failed run's log says: the first error line of the step that failed, or why none is quoted (never an empty quote). */
export type FirstError = { line: string } | { unread: string };

/**
 * THE FIRST ERROR LINE OF THE STEP THAT FAILED, from a job's log. GitHub marks the failure with a `##[error]` line (usually "Process completed with exit code 1", which says nothing), and the line
 * that names the cause is inside the same step, before it: the step is the span from the nearest `##[group]` above the marker, and its output starts after that group's `##[endgroup]` (the lines
 * between are the command echoed, which may say "error" without one). The first line of that output of `log` that reads as an error is quoted, else the marker's own text.
 */
export function firstErrorLine(log: string): FirstError {
  const lines = log.split(/\r?\n/).map((line) => line.replace(LOG_STAMP, "").replace(ANSI, ""));
  const marked = lines.findIndex((line) => line.startsWith(STEP_ERROR));
  if (marked === -1) return { unread: "the failed job's log holds no `##[error]` line" };
  const found = stepOutput(lines, marked).find((line) => !line.startsWith("##[") && ERROR_LINE.test(line)) ?? lines[marked].slice(STEP_ERROR.length);
  const text = found.trim();
  if (text === "") return { unread: "the failed step's error line is empty" };
  return { line: text.length > ERROR_LINE_CHARS ? `${text.slice(0, ERROR_LINE_CHARS - 1)}…` : text };
}

/** The output of the step whose failure `lines` marks at the index `marked`: what follows the echoed command of the nearest group above it. PURE. */
function stepOutput(lines: readonly string[], marked: number): readonly string[] {
  let start = marked;
  while (start > 0 && !lines[start].startsWith(STEP_GROUP)) start -= 1;
  const ended = lines.slice(start, marked).findIndex((line) => line.startsWith(STEP_END));
  return lines.slice(ended === -1 ? start + 1 : start + ended + 1, marked);
}
