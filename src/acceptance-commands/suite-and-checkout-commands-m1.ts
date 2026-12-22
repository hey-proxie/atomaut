/**
 * Split out of `src/acceptance-commands/suite-and-checkout-commands.ts` so every part stays within 500 lines (max-lines burndown, module 28 declarations).,Moved: BlockScan, CommandBlock, ShellScan, TRAILING_COMMENTARY, WORD_ENDING_METACHARACTERS, blockEndAfter, commandLinesAfter, endsInOperator, endsInsideQuote, extractAcceptanceSection, extractSection, fenceEndAfter, headerIndices, isContinued, joinContinuations, joinedLine, labFetchArtifacts, lineEndAfter, matchSectionHeader, readBlockLine, readFencedLine, readOpenLine, readQuotedChar, readShellChar, sectionHeaderPatterns, suiteScriptsFor, takeCommand, unwrapBackticks. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { ACCEPTANCE_FIELD } from "../project-vocabulary.ts";
import {
  SUITE_COMMAND, isDeclarationLine, isSectionHeaderLine, type Section,
} from "./command-classes-and-declarations.ts";

/**
 * EVERY `package.json` script a command invokes, in the order it invokes them -- empty when it is not a
 * whole-suite command at all.
 *
 * THE RESOLUTION IS THE POINT (#2153). `pnpm test` and `pnpm run test:all` are not the same population and
 * must not be charged the same one; naming the script is what lets `suiteTestFiles` read that script's
 * OWN glob instead of a single hard-wired one. `pnpm test` resolves to the `test` script, and
 * `suiteTestFiles` follows its `pnpm run` delegation from there -- this function does not decide that
 * `test` means `test:ts`, because `package.json` already says so.
 *
 * PLURAL, AND #2207 IS WHY. This returned the FIRST match, from one non-global `exec`. The pattern's own
 * `(?:^|&&|\|\||;)` alternation exists to recognise a whole-suite call anywhere in a CHAIN, so
 * `pnpm run test:ts && pnpm run test:org` is a command this grammar accepts -- and it was charged
 * `test:ts`'s 220 files while the shell ran both scripts' 641. The org half's token requirement went
 * unread and the chain classified `runnable` in a job with no token: the 2026-09-09 failure again, from
 * the direction #2153 left open. A command runs every script it names, so it is charged every script it
 * names, and the union is `testFilesRunBy`'s to take.
 *
 * Deduplicated, because `pnpm test && pnpm test` runs one population twice and requires it once.
 */
export function suiteScriptsFor(command: string): string[] {
  return [...new Set([...command.trim().matchAll(SUITE_COMMAND)].map((match) => match[1]))];
}

/**
 * THE FETCH MAPPING, WHICH IS THE WHOLE REASON #1973 IS CHECKABLE AT FILING TIME.
 *
 * `lab-fetch.yml` DECLARES, as data, where each artifact lives ON THE LAB -- and its own
 * "Name it after what it actually is" task writes the copy somewhere else entirely. Both halves are in a
 * checked-in file, so a row that names the lab side can be caught with a string comparison, no corpus and
 * no lab. See `labFetchLocalPath` for the destination half.
 *
 * READ WITHOUT A YAML PARSER, DELIBERATELY. `@a11ign/agent-org` declares no dependencies at all and
 * imports nothing outside the workspace; `yaml` is a dependency of `lab`, `cli` and `worker-fleet`, and
 * reaching it from here would work only by hoisting -- an undeclared dependency that resolves until the
 * day the tree is installed differently. The block is a flat map of `name: "path"` at one indent, so this
 * reads exactly that and nothing else: no anchors, no nesting, no multi-line scalars.
 *
 * A HAND PARSER IS ONLY SAFE BECAUSE SOMETHING COMPARES IT TO THE REAL ONE. `packages/lab` HAS `yaml`, so
 * `acceptance-check-at-filing.test.ts` parses the same file both ways and asserts the two maps are equal
 * -- which is what makes this a reading of the playbook rather than a second statement of it. If that
 * test fails, this function is wrong and the playbook is right.
 *
 * @param playbook the text of `lab-fetch.yml`
 * @returns artifact name -> its path on the lab, values unquoted
 */
export function labFetchArtifacts(playbook: string): Record<string, string> {
  const lines = playbook.split("\n");
  const start = lines.findIndex((line) => /^\s*lab_artifacts:\s*$/.test(line));
  if (start < 0) {
    throw new Error("acceptance-commands: `lab-fetch.yml` has no `lab_artifacts:` map -- its shape "
      + "changed. Refusing to report an empty mapping, which would silently pass every row this check "
      + "exists to refuse.");
  }
  const indentOf = (line: string) => (line.match(/^\s*/) as RegExpMatchArray)[0].length;
  const headerIndent = indentOf(lines[start]);
  const below = lines.slice(start + 1).filter((line) => !/^\s*(#.*)?$/.test(line));
  const outdented = below.findIndex((line) => indentOf(line) <= headerIndent);
  const entries = below.slice(0, outdented < 0 ? below.length : outdented)
    .map((line) => /^\s*([A-Za-z0-9_-]+):\s*(.+?)\s*$/.exec(line)).filter((entry) => entry !== null);
  return entries.reduce<Record<string, string>>((map, entry) => Object.assign(map, { [entry[1]]: entry[2].replace(/^(['"])(.*)\1$/, "$2") }), {});
}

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
 */
export function extractSection(fieldName: string, body: string | null | undefined): Section {
  const text = body ?? "";
  const lines = text.split(/\r\n|\r|\n/);
  const indices = headerIndices(fieldName, lines);
  if (indices.length === 0) return { kind: "missing" };
  if (indices.length > 1) {
    return { kind: "duplicate",
      occurrences: indices.map((index) => ({ line: index + 1, text: lines[index].trim() })) };
  }
  const [headerIndex] = indices;

  const headerMatch = matchSectionHeader(fieldName, lines[headerIndex]);
  // `inline === null` is a title-only heading (#506) -- there is nothing here to run, and it must fall
  // through to `commandLinesAfter` exactly like a bare `## Acceptance` with nothing on its own line.
  const inline = (headerMatch.matched ? headerMatch.inline : null) ?? "";

  const noneMatch = /^none\b\s*[-—]?\s*(.*)$/i.exec(inline);
  if (noneMatch) {
    const reason = noneMatch[1].trim();
    // A STATED reason is what makes "deliberately none" different from silence -- without one, this is
    // not an honest opt-out, it is the missing case wearing the word "none" as a disguise.
    return reason.length > 0 ? { kind: "none", reason } : { kind: "missing" };
  }

  if (inline.length > 0) return { kind: "commands", commands: [unwrapBackticks(inline)] };

  const commands = commandLinesAfter(lines, headerIndex);
  return commands.length > 0 ? { kind: "commands", commands } : { kind: "missing" };
}

/**
 * Every line index where `fieldName`'s header matches -- ALL of them, never just the first. #540:
 * `extractSection` used to stop at `lines.findIndex`'s first hit, so a second `Acceptance:`/`Refutation:`
 * header was invisible -- not truncated, not warned about, simply never looked at again. See this file's
 * own header comment for why the remedy here is to report the ambiguity (a new DUPLICATE outcome) rather
 * than to concatenate every section the way #527 concatenates repeated `Closes:` lines.
 */
function headerIndices(fieldName: string, lines: string[]): number[] {
  return lines
    .map((line, index) => (matchSectionHeader(fieldName, line).matched ? index : -1))
    .filter((index) => index !== -1);
}

/**
 * Whether `line` is this field's header, and -- the fact `sectionHeaderPatterns` alone cannot answer --
 * whether its trailing text is a command at all. `inline: null` means "matched, but nothing here is a
 * command" (a title-only heading); `inline: ""` and a non-empty string are both real captures, exactly as
 * the bare-header and inline-command shapes already behaved.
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
 */
function sectionHeaderPatterns(fieldName: string): { heading: RegExp; plain: RegExp; } {
  return {
    heading: new RegExp(`^\\s*#{1,6}\\s+${fieldName}(:)?\\s*(.*)$`),
    plain: new RegExp(`^\\s*(?:\\*\\*|__)?${fieldName}:(?:\\*\\*|__)?\\s*(.*)$`),
  };
}

// #658: TRAILING PROSE AFTER AN EM-DASH (U+2014 "—", never the ASCII "--") IS COMMENTARY, NEVER PART OF
// THE COMMAND -- for a BARE line with no backticks at all, which has no delimiter as unambiguous as a
// closing backtick. Real Acceptance lines write their own result this way --
// "pnpm exec tsx --test x.test.ts — 12/12 passing" -- and a BARE command in this shape used to classify
// `runnable` with the prose going straight into argv: the command RAN, for real, with
// "— 12/12 passing" as extra arguments, and failed on a file that does not exist -- a genuine command
// failure that blames the test rather than the body that produced it, which is the more expensive half of
// #658 and the one that was not noticed first.
//
// Deliberately NOT done inside `unwrapBackticks`/`extractSection` -- `heading-title-not-command.test.ts`
// pins that a bare line's raw text (including one that happens to contain an em-dash, like a literal
// command named "none — nothing to run") survives EXTRACTION unchanged, and that only `classifyCommand`
// decides whether it is runnable. So this strips at the point a command is actually turned into argv and
// run, in `runOneCommand` below, never at extraction -- the reported line still shows the ORIGINAL text
// so an author can see exactly what was written, while only the truncated form is classified and executed.
//
// The em-dash is the safe, unambiguous marker for THIS purpose: a real shell command practically never
// contains that exact Unicode character, unlike the ASCII `--`, which is common, real flag syntax
// (`pnpm run build --production`) and must NEVER be treated as a delimiter here -- truncating there
// would silently drop a command's own arguments.
export const TRAILING_COMMENTARY = /\s+—.*$/;

// #2088: THE CHARACTERS THAT END A WORD, so a `#` immediately after one of them starts a NEW word and
// therefore a comment. This is bash's own METACHARACTER set, named here rather than left as a regex
// class because the MEMBERSHIP is the whole point and has to be readable back:
//
//   - Whitespace is only five of the ten. `;`, `|`, `&`, `(`, `)`, `<` and `>` end a word just as hard,
//     which is why `echo a;# don't` is two commands in bash and was one swallowed command here.
//   - A QUOTE IS NOT IN HERE AND NEEDS NO ENTRY, which is a claim about the loop rather than the set.
//     A quote does not end a word -- `echo 'a'# don't` leaves the `#` inside the same word, so the `'`
//     in `don't` opens for real and bash says `unexpected EOF while looking for matching '`. The scan
//     gets that right because every quote character is consumed by a branch that `continue`s before
//     word state is updated, so this set is never consulted for one. Adding `'` and `"` to it is
//     therefore INERT -- measured, not assumed: that mutant survives the whole suite. What is NOT
//     inert is looking the set up against `text[i - 1]` instead of carrying the state; that mutant is
//     killed by the escape row in `#2088 THE CONTROLS`.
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

function readFencedLine(block: CommandBlock, lineIndex: number): number {
  const trimmed = block.lines[lineIndex].trim();
  if (trimmed === "" || trimmed.startsWith("#")) return lineIndex + 1;
  // A continuation is understood to still be part of the command that started it, whatever it looks
  // like on its own -- the stop rules below apply only to where a command BEGINS.
  return takeCommand(block, lineIndex, fenceEndAfter(block.lines, lineIndex));
}

function readOpenLine(block: CommandBlock, lineIndex: number): number {
  const { lines, commands } = block;
  const trimmed = lines[lineIndex].trim();
  if (trimmed === "") return commands.length === 0 ? lineIndex + 1 : lines.length; // leading blank, before any command -- not the terminator
  if (/^#{1,6}\s/.test(trimmed)) return lines.length;
  // #1035: `History: full` IS A DECLARATION, NOT A COMMAND, wherever it sits. It is read from the WHOLE
  // body by `hasFullHistoryDeclaration`, so a line inside a section is still honoured -- but this loop
  // used to take it as a command AND, being followed by a blank line, terminate on the next one, so the
  // fenced block below it was never reached. Measured:
  //
  //     INSIDE  the section:  commands = ["History: full"]     <- the prose line, and nothing else
  //     OUTSIDE the section:  commands = ["pnpm exec tsx --test …"]
  //
  // The tool then reported "every command above was refused" (true, of a command the author never wrote
  // as one) and "`History: full` is declared, but no named test file declares `// requires: history`"
  // (the named file declares it on line 13) -- one placement, two messages, neither naming it. Skipping
  // rather than refusing, because the declaration is position-independent by design and honouring it
  // wherever it lands is the behaviour the author already expects.
  // #2099: `Hand-run:` joins it, for the identical reason and against the identical measured failure --
  // a declaration is position-independent, so a row that writes it under `## Acceptance` (the natural
  // place, next to the command it is about) must not have it taken as a command that then terminates
  // the scan before the real command below it. Both are asked in one call; see `isDeclarationLine`.
  if (isDeclarationLine(trimmed)) return lineIndex + 1;

  // #438: stops on ANY of the three known section headers, not just Mutation:, so a bare (non-heading)
  // `Refutation:` line ends an in-progress Acceptance: block instead of being read as one more command.
  if (isSectionHeaderLine(trimmed)) return lines.length;
  return takeCommand(block, lineIndex, blockEndAfter(lines, lineIndex));
}

function takeCommand({ lines, commands }: CommandBlock, lineIndex: number, limit: number): number {
  const { command, consumed } = joinContinuations(lines, lineIndex, lines[lineIndex].trim(), limit);
  commands.push(unwrapBackticks(command));
  return lineIndex + consumed + 1;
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
 */
function unwrapBackticks(command: string): string {
  if (/^`[^`]+`$/.test(command)) return command.slice(1, -1);
  const trailingProseAfterClose = /^`([^`]+)`/.exec(command.trim());
  return trailingProseAfterClose ? trailingProseAfterClose[1] : command;
}

/**
 * #2068: THE EXCLUSIVE INDEX AT WHICH A BARE BLOCK ENDS -- where `joinContinuations` must stop. It is the first line that
 * would have ended the block anyway (blank, markdown heading, or another section's header), so a continuation can
 * never consume a line the loop itself would have stopped at.
 */
function blockEndAfter(lines: string[], startIndex: number): number {
  return lineEndAfter(lines, startIndex, (trimmed) => trimmed === "" || /^#{1,6}\s/.test(trimmed) || isSectionHeaderLine(trimmed));
}

/**
 * #2068: THE EXCLUSIVE INDEX AT WHICH A FENCED COMMAND ENDS -- the closing fence, where `joinContinuations` must stop.
 */
function fenceEndAfter(lines: string[], startIndex: number): number {
  return lineEndAfter(lines, startIndex, (trimmed) => trimmed.startsWith("```"));
}

/** The index of the first line after `startIndex` whose trimmed text `ends` accepts, or the number of lines when none does. */
function lineEndAfter(lines: string[], startIndex: number, ends: (trimmed: string) => boolean): number {
  for (let i = startIndex + 1; i < lines.length; i++) {
    if (ends(lines[i].trim())) return i;
  }
  return lines.length;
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
 * @param lines the block's lines, the command's continuations read from
 * @param startIndex the index of the command's first line
 * @param firstLine the command's first line, trimmed
 * @param limit exclusive index past which no line may be consumed
 */
function joinContinuations(lines: string[], startIndex: number, firstLine: string, limit: number): { command: string; consumed: number; } {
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

function joinedLine(command: string, next: string): string {
  // Quote state first: a trailing `\` INSIDE a single-quoted string is a literal backslash, never a
  // continuation, so asking about the quote before the backslash is what keeps that one intact.
  if (endsInsideQuote(command)) return `${command}\n${next.replace(/\s+$/, "")}`;
  if (/\\\s*$/.test(command)) return `${command.replace(/\\\s*$/, "").trimEnd()} ${next.trim()}`;
  // #2178: the operator stays -- it is part of the command -- and the two lines are joined by a space.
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
 */
export function endsInsideQuote(text: string): boolean {
  // The start of the text is the start of a word; everything else is decided as the scan passes it.
  let scan: ShellScan = { quote: null, atWordStart: true, next: 0 };
  while (scan.next < text.length) scan = readShellChar(text, scan);
  return scan.quote !== null;
}

type ShellScan = { quote: string | null; atWordStart: boolean; next: number; };

function readShellChar(text: string, scan: ShellScan): ShellScan {
  const char = text[scan.next];
  if (scan.quote !== null) return readQuotedChar(char, scan);
  // An unquoted `#` at the start of a word is a comment: everything after it is text, so nothing in it
  // can open a quote. Ending the scan here keeps `quote` as it is, and an open quote BEFORE a comment is
  // impossible by construction -- `quote` is null on this branch.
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
 */
export function endsInOperator(text: string): boolean {
  return /(?<!\\)(?:&&|\|\|?|\|&)\s*$/.test(text);
}
