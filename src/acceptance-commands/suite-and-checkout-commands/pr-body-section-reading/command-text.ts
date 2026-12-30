/**
 * What is taken off a command line before it is a command: the backticks that wrap it and the commentary after an em-dash.
 */

/**
 * #419: A BACKTICKED COMMAND IS STILL THE COMMAND. This repository's own prose convention wraps a command
 * in single backticks (`` `like this` ``), and that is exactly wrong for a line the extractor hands
 * verbatim to bash -- the backticks stayed attached, so the file check saw `` `pnpm `` as a token and
 * reported it missing for a command that runs perfectly. Stripped only when they wrap the WHOLE command
 * (start and end), never partial backticks inside one, which are the author's own quoting to preserve.
 *
 * #658: A CLOSING BACKTICK IS ALSO AN UNAMBIGUOUS END-OF-COMMAND MARKER ON ITS OWN, even when it is not
 * the LAST character of the line -- "`pnpm exec tsx --test x.test.ts` — 12/12 passing, was 7" used to fail the
 * whole-line-wrap test above (the backtick was no longer at the end), so the leading backtick stayed
 * attached and became part of the executable name: `is not a command (no executable "`pnpm")`, a message
 * that sends a reader to check whether pnpm is installed, never to suspect a stray backtick. A line that
 * OPENS with a backtick and has a later closing one is still exactly the #419 shape; everything after the
 * close is discarded the same way `extractSection`'s own inline-command form already discards everything
 * before a header's colon -- a boundary the author drew, not text this parser gets to keep by default.
 *
 * @param command the Acceptance line as written
 */
export function unwrapBackticks(command: string): string {
  if (/^`[^`]+`$/.test(command)) return command.slice(1, -1);
  const trailingProseAfterClose = /^`([^`]+)`/.exec(command.trim());
  return trailingProseAfterClose ? trailingProseAfterClose[1] : command;
}

/**
 * Trailing prose after an em-dash (U+2014, never the ASCII `--`) is commentary, not part of a bare command, because a real shell
 * command practically never contains that character while `--` is real flag syntax. It is stripped when the command becomes argv,
 * not at extraction, so the reported line keeps the author's text.
 */
const TRAILING_COMMENTARY = /\s+—.*$/;

export function stripTrailingCommentary(command: string): string {
  return command.replace(TRAILING_COMMENTARY, "").trimEnd();
}
