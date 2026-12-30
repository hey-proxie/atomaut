/**
 * Finds a PR body's `Acceptance:` section by its header and says what it holds. The command lines under a bare header, and where a shell line ends, are read in `pr-body-section-reading/`.
 */
import { ACCEPTANCE_FIELD } from "../../project/project-vocabulary.ts";
import type { Section } from "../command-classes-and-declarations.ts";
import type { HeaderMatch, SectionHeaderPatterns } from "./pr-body-section-reading.types.ts";
import { commandLinesAfter } from "./pr-body-section-reading/command-block.ts";
import { unwrapBackticks } from "./pr-body-section-reading/command-text.ts";

export function extractAcceptanceSection(body: string | null): Section {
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
export function extractSection(fieldName: string, body: string | null): Section {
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
function matchSectionHeader(fieldName: string, line: string): HeaderMatch {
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
function sectionHeaderPatterns(fieldName: string): SectionHeaderPatterns {
  return {
    heading: new RegExp(String.raw`^\s*#{1,6}\s+${fieldName}(:)?\s*(.*)$`),
    plain: new RegExp(String.raw`^\s*(?:\*\*|__)?${fieldName}:(?:\*\*|__)?\s*(.*)$`),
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
