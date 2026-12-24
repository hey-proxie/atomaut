/**
 * Reads a PR body's `Acceptance:` section into the command lines it names, and answers the shell-quoting questions that reading depends on.
 */
import { ACCEPTANCE_FIELD } from "../../project/project-vocabulary.ts";
import { isDeclarationLine, isSectionHeaderLine, type Section } from "../command-classes-and-declarations.ts";

export function extractAcceptanceSection(body: string | null | undefined): Section {
  return extractSection(ACCEPTANCE_FIELD, body);
}

/**
 * Pure. Finds a named section (`Acceptance:` or `Refutation:`) of a PR body and returns what it says,
 * never what it should say. One parser for both fields -- #438's own rule, because this parser has
 * already been fixed five times for forms authors keep writing (#419, #424, #432), and a second dialect
 * would need every one of those fixes again, silently, one form at a time.
 *
 * Supports two shapes, both seen in real PR bodies in this repo: the command INLINE on the header's own
 * line (`Acceptance: node -e "process.exit(1)"` -- the exact shape #353's own acceptance test uses), or a
 * bare header followed by one command per subsequent non-empty, non-comment line, up to a blank line, a
 * markdown heading, a fenced-code delimiter (stripped, not treated as a command), or another section's
 * header, whichever comes first.
 *
 * #419: A MARKDOWN HEADING IS THE HEADER TOO. `## Acceptance`, `## Acceptance:` and `### Acceptance:` all
 * used to parse as MISSING, because the pattern was anchored at the START of the line with no notion of a
 * `#` prefix -- and every OTHER section in this repo's own PR template uses `## ` headings, so that is the
 * natural shape an author reaches for. Four of seven open PRs failed on it at once. There is no reading in
 * which `## Acceptance` means something other than the field, so it is accepted rather than warned about --
 * "anything relying on a human to remember does not happen" applied to a parser instead of a person.
 *
 * #540: MORE THAN ONE HEADER RETURNS `{ kind: "duplicate" }` -- naming every occurrence's line number and
 * raw text -- rather than picking one silently. THE JOB FAILS on it, same as MISSING, because a body this
 * parser cannot read unambiguously is not one it should guess at.
 *
 * A `none` declaration counts only with a stated reason: without one it is the missing case wearing the word `none`.
 *
 * @param fieldName the field's name, e.g. `Acceptance`
 * @param body the PR body to read, or `null` when there is none
 */
export function extractSection(fieldName: string, body: string | null | undefined): Section {
  const text = body ?? "";
  const lines = text.split(/\r\n|\r|\n/);
  const indices = headerIndices(fieldName, lines);
  if (indices.length === 0) return { kind: "missing" };
  if (indices.length > 1) return duplicateSection(lines, indices);
  return sectionFromHeader(fieldName, lines, indices[0]);
}

function duplicateSection(lines: string[], indices: number[]): Section {
  return { kind: "duplicate",
    occurrences: indices.map((index) => ({ line: index + 1, text: lines[index].trim() })) };
}

function sectionFromHeader(fieldName: string, lines: string[], headerIndex: number): Section {
  const headerMatch = matchSectionHeader(fieldName, lines[headerIndex]);
  const inline = (headerMatch.matched ? headerMatch.inline : null) ?? "";
  const declaredNone = noneSection(inline);
  if (declaredNone !== null) return declaredNone;

  if (inline.length > 0) return { kind: "commands", commands: [unwrapBackticks(inline)] };

  const commands = commandLinesAfter(lines, headerIndex);
  return commands.length > 0 ? { kind: "commands", commands } : { kind: "missing" };
}

function noneSection(inline: string): Section | null {
  const noneMatch = /^none\b\s*[-—]?\s*(.*)$/i.exec(inline);
  if (noneMatch === null) return null;
  const reason = noneMatch[1].trim();
  return reason.length > 0 ? { kind: "none", reason } : { kind: "missing" };
}

/**
 * Whether `line` is this field's header, and -- the fact `sectionHeaderPatterns` alone cannot answer --
 * whether its trailing text is a command at all. `inline: null` means "matched, but nothing here is a
 * command" (a title-only heading); `inline: ""` and a non-empty string are both real captures, exactly as
 * the bare-header and inline-command shapes already behaved.
 *
 * @param fieldName the field's name, e.g. `Acceptance`
 * @param line one line of the PR body
 */
function matchSectionHeader(fieldName: string, line: string): { matched: false; } | { matched: true; inline: string | null; } {
  const { heading, plain } = sectionHeaderPatterns(fieldName);
  const headingMatch = heading.exec(line);
  if (headingMatch) {
    const hasColon = headingMatch[1] === ":";
    return { matched: true, inline: hasColon ? headingMatch[2].trim() : null };
  }
  const plainMatch = plain.exec(line);
  if (plainMatch) return { matched: true, inline: plainMatch[1].trim() };
  return { matched: false };
}

/**
 * #506: A MARKDOWN HEADING'S TRAILING TEXT IS A TITLE, NOT A COMMAND -- unless a colon follows the field
 * name, which is the one shape the inline-command form actually means (`Acceptance: <command>`, the shape
 * #353's own acceptance test uses). The single pattern this used to be could not tell the two apart: `##
 * Acceptance:?` and `(.*)` shared one capture group, so `## Acceptance -- old read vs new` and `##
 * Acceptance: pnpm test` produced the identical shape, and `extractSection` ran the FIRST as a command.
 * Caught live on PR #500: `## Acceptance — old read vs new, on the live queue` sent `— old read vs new, on
 * the live queue` to bash. Before #446 this would have been silently EXECUTED (a real word like `test` at
 * the front exits 0 on any non-empty string, a green acceptance that ran nothing -- #446's own defect,
 * arriving through the heading instead of a body line); after #446 it is a loud but wrongly-attributed
 * refusal, naming the missing executable rather than the heading that produced it.
 *
 * Two separate patterns, because a heading and the bold/plain form disagree about what "no colon" means:
 * a bare `## Acceptance` heading with no colon at all is the ESTABLISHED (#419) "commands come from the
 * lines below" shape, so a heading with prose after it and no colon must read the identical way, never as
 * a command. The bold/plain form has no such ambiguity -- `Acceptance:` always requires the colon to match
 * at all, so anything it captures was always meant as inline.
 *
 * THE LINE-START ANCHOR (`^\s*`) IS DELIBERATE, AND #522 IS THE PROOF -- both directions at once. #506
 * (above) is a heading whose trailing text was wrongly taken as a command; the mirror fault is prose
 * ABOUT the field being wrongly taken as its header. #522's own PR body says "an Acceptance/Refutation
 * command's file actually declares..." mid-sentence, and this parser correctly reads that as prose, not a
 * header -- which is also why that same PR shipped with no real `Acceptance:` section at all (a body full
 * of correctly-ignored mentions is indistinguishable, to an author skimming it, from one that declares a
 * real command). Widening the match to be more forgiving of one direction reliably breaks the other; both
 * behaviours are currently correct and in tension, which is why the anchor stays exactly this strict.
 *
 * @param fieldName the field's name, e.g. `Acceptance`
 */
function sectionHeaderPatterns(fieldName: string): { heading: RegExp; plain: RegExp; } {
  return {
    heading: new RegExp(`^\\s*#{1,6}\\s+${fieldName}(:)?\\s*(.*)$`),
    plain: new RegExp(`^\\s*(?:\\*\\*|__)?${fieldName}:(?:\\*\\*|__)?\\s*(.*)$`),
  };
}

/**
 * Every line index where `fieldName`'s header matches -- ALL of them, never just the first. #540:
 * `extractSection` used to stop at `lines.findIndex`'s first hit, so a second `Acceptance:`/`Refutation:`
 * header was invisible -- not truncated, not warned about, simply never looked at again. See this file's
 * own header comment for why the remedy here is to report the ambiguity (a new DUPLICATE outcome) rather
 * than to concatenate every section the way #527 concatenates repeated `Closes:` lines.
 *
 * @param fieldName the field's name, e.g. `Acceptance`
 * @param lines the PR body split into lines
 */
function headerIndices(fieldName: string, lines: string[]): number[] {
  return lines
    .map((line, index) => (matchSectionHeader(fieldName, line).matched ? index : -1))
    .filter((index) => index !== -1);
}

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
function unwrapBackticks(command: string): string {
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

/**
 * The characters that end a word, so a `#` immediately after one of them starts a comment, as in bash's own metacharacter set.
 * Whitespace is only five of the ten: `;`, `|`, `&`, `(`, `)`, `<` and `>` end a word just as hard, so `echo a;# x` is two commands.
 * Quotes are not in the set, because every quote is consumed before the set is consulted, so a `#` after a quote stays in its word.
 */
const WORD_ENDING_METACHARACTERS = new Set(["|", "&", ";", "(", ")", "<", ">", " ", "\t", "\n"]);

/**
 * The lines of a bare `Acceptance:` block, one command per line -- split out of `extractAcceptanceSection`
 * purely to keep that function's complexity within this repo's ESLint budget; the two are one algorithm.
 *
 * FENCE-AWARE, because `#` is ambiguous outside one: a bare `# 1. explain this` at the top level of a PR
 * body reads as a markdown heading and correctly ends the section, but the identical text inside a
 * ```shell fence is a shell comment annotating the command below it (real shape: #331's own issue body
 * used exactly this). The same character means opposite things depending on where it sits, so this has to
 * track that rather than guess from the character alone.
 *
 * HTML-COMMENT-AWARE, for the same reason and a sharper cost. GitHub's own PR-template convention is an
 * HTML comment (`<!-- one command per line -->`) left under a field as unfilled guidance, so a template
 * built from this repo's own `.github/pull_request_template.md` produces exactly that shape under
 * `Acceptance:`. Unlike `#`, `<!--` is never ambiguous with a heading -- it is always a comment, fenced or
 * not -- so it is stripped in both places rather than only inside a fence. Left unstripped, that line
 * reached `execSync` with `shell: "/bin/bash"`: bash reads `<!--` as a redirect from a file named `--`,
 * which errors loudly rather than doing something silent -- but the failure was baffling to an author who
 * never wrote a command at all, on the exact PR-body shape GitHub's own convention encourages.
 *
 * #419 FOLLOW-UP: A BLANK LINE AFTER THE HEADER IS NOT THE TERMINATOR -- ONLY A BLANK LINE AFTER A COMMAND
 * IS. Markdown convention puts a blank line after every heading (every other `## ` section in this repo's
 * own PR template has one), so `## Acceptance` -- the very form #419 just made acceptable -- combined with
 * that convention landed straight back on MISSING: the block "ended" at the blank line before a single
 * command was ever read. `Acceptance:` followed by a blank line has the identical shape. So a blank line
 * is skipped while NO command has been found yet, and still ends the block the moment one has -- which
 * keeps `Acceptance:` + blank + `Mutation:` reading as MISSING (correct: the block never gains a command)
 * while letting `## Acceptance` + blank + a real command through.
 *
 * @param lines the PR body's lines
 * @param headerIndex the index of the field's header line
 */
function commandLinesAfter(lines: string[], headerIndex: number): string[] {
  const commands: string[] = [];
  let scan: BlockScan = { next: headerIndex + 1, inFence: false, inHtmlComment: false };
  while (scan.next < lines.length) scan = readBlockLine({ lines, commands }, scan);
  return commands;
}

type CommandBlock = { lines: string[]; commands: string[]; };

type BlockScan = { next: number; inFence: boolean; inHtmlComment: boolean; };

function readBlockLine(block: CommandBlock, scan: BlockScan): BlockScan {
  const trimmed = block.lines[scan.next].trim();
  const following = { ...scan, next: scan.next + 1 };
  if (scan.inHtmlComment || trimmed.startsWith("<!--")) return { ...following, inHtmlComment: !trimmed.includes("-->") };
  if (trimmed.startsWith("```")) return { ...following, inFence: !scan.inFence };
  return { ...scan, next: scan.inFence ? readFencedLine(block, scan.next) : readOpenLine(block, scan.next) };
}

/**
 * A continuation line still belongs to the command that started it, whatever it looks like alone: the stop rules
 * apply only to where a command begins.
 *
 * @param block the section's lines and the commands read so far
 * @param lineIndex the index of the fenced line being read
 */
function readFencedLine(block: CommandBlock, lineIndex: number): number {
  const trimmed = block.lines[lineIndex].trim();
  if (trimmed === "" || trimmed.startsWith("#")) return lineIndex + 1;
  return takeCommand(block, lineIndex, fenceEndAfter(block.lines, lineIndex));
}

/**
 * Reads one line of a bare block outside a fence. A declaration line such as `History: full` or `Hand-run:` is skipped rather
 * than taken as a command, because a declaration is position-independent and would otherwise end the scan before the real command
 * below it. A bare line naming any of the known section headers ends the block, so it is not read as one more command.
 *
 * @param block the section's lines and the commands read so far
 * @param lineIndex the index of the line being read
 */
function readOpenLine(block: CommandBlock, lineIndex: number): number {
  const { lines, commands } = block;
  const trimmed = lines[lineIndex].trim();
  if (trimmed === "") return commands.length === 0 ? lineIndex + 1 : lines.length;
  if (/^#{1,6}\s/.test(trimmed)) return lines.length;
  if (isDeclarationLine(trimmed)) return lineIndex + 1;
  if (isSectionHeaderLine(trimmed)) return lines.length;
  return takeCommand(block, lineIndex, blockEndAfter(lines, lineIndex));
}

function takeCommand({ lines, commands }: CommandBlock, lineIndex: number, limit: number): number {
  const { command, consumed } = joinContinuations({ lines, startIndex: lineIndex, firstLine: lines[lineIndex].trim(), limit });
  commands.push(unwrapBackticks(command));
  return lineIndex + consumed + 1;
}

/**
 * #2068: THE EXCLUSIVE INDEX AT WHICH A BARE BLOCK ENDS -- where `joinContinuations` must stop. It is the first line that
 * would have ended the block anyway (blank, markdown heading, or another section's header), so a continuation can
 * never consume a line the loop itself would have stopped at.
 *
 * @param lines the section's lines
 * @param startIndex the index of the command's first line
 */
function blockEndAfter(lines: string[], startIndex: number): number {
  return lineEndAfter(lines, startIndex, (trimmed) => trimmed === "" || /^#{1,6}\s/.test(trimmed) || isSectionHeaderLine(trimmed));
}

/**
 * The index of the first line after `startIndex` whose trimmed text `ends` accepts, or the number of lines when none does.
 *
 * @param lines the section's lines
 * @param startIndex the index the search starts after
 * @param ends the test that marks the end line
 */
function lineEndAfter(lines: string[], startIndex: number, ends: (trimmed: string) => boolean): number {
  for (let i = startIndex + 1; i < lines.length; i++) {
    if (ends(lines[i].trim())) return i;
  }
  return lines.length;
}

/**
 * #2068: THE EXCLUSIVE INDEX AT WHICH A FENCED COMMAND ENDS -- the closing fence, where `joinContinuations` must stop.
 *
 * @param lines the section's lines
 * @param startIndex the index of the command's first line
 */
function fenceEndAfter(lines: string[], startIndex: number): number {
  return lineEndAfter(lines, startIndex, (trimmed) => trimmed.startsWith("```"));
}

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
function joinContinuations(options: { lines: string[]; startIndex: number; firstLine: string; limit: number; }): { command: string; consumed: number; } {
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

type ShellScan = { quote: string | null; atWordStart: boolean; next: number; };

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
  if (scan.quote === '"' && char === "\\") return { ...scan, next: scan.next + 2 };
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
