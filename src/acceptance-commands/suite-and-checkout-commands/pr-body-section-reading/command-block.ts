/**
 * The command lines under a bare field header, one command each: which lines are skipped, and where the block ends.
 */
import { isDeclarationLine, isSectionHeaderLine } from "../../command-classes-and-declarations.ts";
import type { BlockScan, CommandBlock, LineEndTest } from "./command-block.types.ts";
import { unwrapBackticks } from "./command-text.ts";
import { joinContinuations } from "./shell-continuation.ts";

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
export function commandLinesAfter(lines: string[], headerIndex: number): string[] {
  const commands: string[] = [];
  let scan: BlockScan = { next: headerIndex + 1, inFence: false, inHtmlComment: false };
  while (scan.next < lines.length) scan = readBlockLine({ lines, commands }, scan);
  return commands;
}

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
 * @param isEnd the test that marks the end line
 */
function lineEndAfter(lines: string[], startIndex: number, isEnd: LineEndTest): number {
  for (let i = startIndex + 1; i < lines.length; i++) {
    if (isEnd(lines[i].trim())) return i;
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
