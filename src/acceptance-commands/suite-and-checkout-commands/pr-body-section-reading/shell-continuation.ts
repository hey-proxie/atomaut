/**
 * Whether a command line is finished, as bash would read it (an open quote, a trailing `\` or operator), and the joining of the lines that finish it.
 */
import type { ContinuationRequest, JoinedCommand, ShellScan } from "./shell-continuation.types.ts";

/**
 * The characters that end a word, so a `#` immediately after one of them starts a comment, as in bash's own metacharacter set.
 * Whitespace is only five of the ten: `;`, `|`, `&`, `(`, `)`, `<` and `>` end a word just as hard, so `echo a;# x` is two commands.
 * Quotes are not in the set, because every quote is consumed before the set is consulted, so a `#` after a quote stays in its word.
 */
const WORD_ENDING_METACHARACTERS = new Set(["|", "&", ";", "(", ")", "<", ">", " ", "\t", "\n"]);

/**
 * #419: A `\` LINE CONTINUATION IS ONE COMMAND, NOT TWO. Read line by line, a shell continuation split the
 * command in half: the first half ended in a dangling backslash and the second half became its OWN
 * "command" -- a bare filename or flag that fails the moment it is run on its own. Joins forward from
 * `startIndex` while the accumulated text still ends in `\`, so an author can chain any number of
 * continuation lines exactly as they would in a real shell script.
 *
 * #2068: AN UNCLOSED QUOTE IS THE SAME FACT IN ANOTHER SPELLING, and it cost a red `acceptance` and a red
 * `gate` on a row whose command was correct (#1989 on PR #2064, run 35832677295): a four-line
 * `node --input-type=module -e '…'` reached `/bin/bash -c` as four fragments, the first of them
 * `unexpected EOF while looking for matching '`. bash itself would have kept reading, so this does --
 * JOINING rather than refusing, because unlike #540's two `Acceptance:` headers there is exactly one
 * reading of an unclosed quote, and an author who reflows nothing gets the command they wrote.
 *
 * THE TWO JOINS ARE NOT THE SAME JOIN, because the author wrote different things. A `\` continuation is
 * bash's own "pretend the newline is not there", so the lines are joined by a SPACE with the backslash
 * dropped. A newline inside a quote is a LITERAL newline in the string -- what `python -c` indentation and
 * any multi-line here-string depend on -- so those lines are joined by the newline itself, and the
 * continuation keeps its leading whitespace for the same reason.
 *
 * `limit` is exclusive and stops the scan at the end of the block (the closing fence, or whatever ends a
 * bare one). Without it an unclosed quote -- a real typo, not a continuation -- would swallow the closing
 * fence and every section after it, turning one malformed command into a body this parser reads wrongly
 * end to end.
 *
 *
 *
 * @param options the block's lines and where the command stands in them
 * @param options.lines the block's lines, the command's continuations read from
 * @param options.startIndex the index of the command's first line
 * @param options.firstLine the command's first line, trimmed
 * @param options.limit exclusive index past which no line may be consumed
 */
export function joinContinuations(options: ContinuationRequest): JoinedCommand {
  const { lines, startIndex, firstLine, limit } = options;
  let command = firstLine;
  let consumed = 0;
  while (startIndex + consumed + 1 < limit && isContinued(command)) {
    command = joinedLine(command, lines[startIndex + consumed + 1]);
    consumed += 1;
  }
  return { command, consumed };
}

function isContinued(command: string): boolean {
  return endsInsideQuote(command) || /\\\s*$/.test(command) || endsInOperator(command);
}

/**
 * Joins a continuation line onto the command so far. The quote is checked first, because a trailing `\` inside a single-quoted
 * string is a literal backslash, never a continuation. A trailing operator stays, since it is part of the command.
 *
 * @param command the command so far
 * @param next the continuation line
 */
function joinedLine(command: string, next: string): string {
  if (endsInsideQuote(command)) return `${command}\n${next.replace(/\s+$/, "")}`;
  if (/\\\s*$/.test(command)) return `${command.replace(/\\\s*$/, "").trimEnd()} ${next.trim()}`;
  return `${command.trimEnd()} ${next.trim()}`;
}

/**
 * #2068: DOES THIS TEXT END WITH A QUOTE STILL OPEN? -- the second spelling of "this command is not
 * finished yet", and the reason it has to be scanned rather than matched by a regex.
 *
 * A regex counting quotes cannot tell an APOSTROPHE from an opening quote, and this repository's own
 * Acceptance lines are full of both: `pnpm run x # don't skip` is balanced and must never join, while
 * `node -e 'const a = 1;` is not and must. Tracking state across the line answers both with one rule, and
 * it is bash's own rule -- inside `'`, nothing escapes and `"` is literal; inside `"`, `\` escapes the
 * next character and `'` is literal; outside both, `\` escapes and an unquoted `#` starting a word begins
 * a comment that runs to end of line, so a `'` inside it is text rather than syntax.
 *
 * #2088: THAT EXAMPLE USED TO BE STATED TOO BROADLY, and the overstatement was the defect. `pnpm run x #
 * don't skip` is balanced ONLY because of the space before the `#`: the scanner asked whether the
 * previous character was WHITESPACE, so `pnpm run x;# don't skip` -- two commands to bash, one comment
 * and an apostrophe inside it -- walked into the comment text, opened a quote on the `'`, never closed
 * it, and JOINED the next Acceptance command onto this one. `acceptance` then reported on a command
 * nobody wrote. A word begins after any of `WORD_ENDING_METACHARACTERS`, not after whitespace alone.
 *
 * Word start is CARRIED rather than looked back at, because `text[i - 1]` cannot see an escape: in
 * `echo a\;# x` the `;` is literal, the word never ended, and bash keeps the `#` as text -- so reading
 * the raw previous character would call a comment where there is none, the mirror of the bug above.
 *
 * It is deliberately NOT a full shell parser: `$(…)`, backticks and heredocs also span lines, and none of
 * them is the measured shape (#1989's four-line `node --input-type=module -e '…'`). A shape this does not
 * recognise is read exactly as it was before -- one line, one command -- rather than guessed at.
 *
 * The scan starts at a word start, and everything else is decided as it passes.
 *
 * @param text the command so far
 */
export function endsInsideQuote(text: string): boolean {
  let scan: ShellScan = { quote: null, atWordStart: true, next: 0 };
  while (scan.next < text.length) scan = readShellChar(text, scan);
  return scan.quote !== null;
}

/**
 * Reads one character of a shell line. An unquoted `#` at the start of a word starts a comment, so nothing after it can open a
 * quote and the scan ends there.
 *
 * @param text the command line being scanned
 * @param scan where the scan stands
 */
function readShellChar(text: string, scan: ShellScan): ShellScan {
  const char = text[scan.next];
  if (scan.quote !== null) return readQuotedChar(char, scan);
  if (char === "#" && scan.atWordStart) return { ...scan, next: text.length };
  const quote = char === "'" || char === '"' ? char : null;
  return { quote, atWordStart: WORD_ENDING_METACHARACTERS.has(char), next: scan.next + (char === "\\" ? 2 : 1) };
}

function readQuotedChar(char: string, scan: ShellScan): ShellScan {
  if (char === "\\" && scan.quote === '"') return { ...scan, next: scan.next + 2 };
  return { ...scan, quote: char === scan.quote ? null : scan.quote, next: scan.next + 1 };
}

/**
 * #2178: DOES THIS TEXT END IN A SHELL OPERATOR THAT NEEDS A RIGHT-HAND SIDE? -- the third spelling of "this
 * command is not finished yet", and the least ambiguous: a line ending in `&&`, `||`, `|` or `|&` is never a
 * complete command, so the next line is its other half. Not joining it sent `pnpm run build &&` to bash as a
 * syntax error and ran `pnpm test` on its own, where it could pass -- with the condition the author wrote
 * gone.
 *
 * A single trailing `&` is NOT here: it backgrounds the command, which is complete. An operator preceded by
 * a backslash is a literal character. Quote state is asked BEFORE this by `joinContinuations`, so an
 * operator inside an open string never reaches it. A trailing `# comment` after the operator is not looked
 * through: bash would still continue, but reading that line as complete is the pre-#2178 behaviour, not a
 * new one, and the author can move the comment.
 *
 * @param text the command line to test
 */
export function endsInOperator(text: string): boolean {
  return /(?<!\\)(?:&&|\|\|?|\|&)\s*$/.test(text);
}
