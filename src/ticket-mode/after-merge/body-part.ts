// @ts-check
import type { AfterMergeNaming } from "../../plugins/contracts/after-merge-naming.ts";
import { afterMergeLines } from "../done-when.ts";
import type { Keywords } from "../source.ts";
import { linesOf, sectionEnd, type Line } from "../ticket-decisions.ts";
import { closingMentionsIn } from "../ticket-references.ts";
import { lineKey, namedOwner, namesLine, runnerPhrase, UNPLANNED_RUNNER } from "./checks.ts";
import { plannedChecksLeniently } from "./plan-section.ts";

/** One After-merge line of the ticket, and who runs it, in the words the part prints. */
export type AfterMergeRun = Readonly<{ line: string; who: string }>;

/** A line with its place in the ticket's After-merge list, and as it is quoted. */
type NumberedRun = AfterMergeRun & Readonly<{ number: number; quoted: string }>;

type Range = Readonly<{ from: number; to: number }>;

const NAMING: AfterMergeNaming = "names how that line will be run and by whom";

const PART_HEADING = "## After merge: how and by whom";

/** What the worker's brief says of the reviewer's rule, and of the short form `pr:open` writes the part from. */
export const AFTER_MERGE_BRIEF_RULE = `For every line under the ticket's "After merge" part, the pull request body ${NAMING}: under the heading \`${PART_HEADING}\`, quote each line and say both. `
  + "`pr:open` writes that part for each line the body does not name, from a body line `After-merge-how: <n> — <how>`, where `<n>` is the line's place in the ticket's After-merge list.";

const AFTER_MERGE_SECTION = /^(#{2,6})\s+after[\s-]*merge\b/i;
const HOW_LINE = /^\s*(?:[-*]\s+)?After-merge-how:[ \t]*(\d+)[ \t]*(?:—|–|--|-|:)?(.*)$/;
const TOP_BULLET = /^[-*]\s/;
const INDENTED = /^\s+\S/;
const PART_HOW = /\*\*How:\*\*([\s\S]*)$/;
const PLACEHOLDER = /^<[^<>]*>$/;

/**
 * The ticket's After-merge lines, each with who runs it: the owner the line names, else the runner an attached plan gives it, else an agent. PURE.
 * @param description the ticket's description, as the tracker stores it
 * @param plans the texts of the plans attached to the ticket
 */
export function afterMergeRunsOf(description: string | null | undefined, plans: readonly string[]): AfterMergeRun[] {
  const planned = plannedChecksLeniently(plans);
  return afterMergeLines(description).map(({ line, owner }) => ({
    line, who: namedOwner(owner) ?? runnerPhrase(planned.findLast((check) => namesLine(check.line, line))?.runner ?? UNPLANNED_RUNNER),
  }));
}

/**
 * The body as it is to be sent: every After-merge line of the ticket named. A line the body's After-merge section does not quote is added from its `After-merge-how:` line, and refused with none.
 * A ticket with no such lines leaves the body as it is. PURE.
 * @param body the pull request's body
 * @param runs the ticket's After-merge lines, each with who runs it
 * @param keywords the tracker's two words
 */
export function withAfterMergePart(body: string, runs: readonly AfterMergeRun[], keywords: Keywords): { body: string } | { refusal: string } {
  if (runs.length === 0) return { body };
  const lines = runs.map((run, at) => ({ ...run, number: at + 1, quoted: quotable(run.line, keywords) }));
  const quotes = (text: string, { quoted }: NumberedRun): boolean => lineKey(quotable(text, keywords)).includes(lineKey(quoted));
  const { rest, hows } = takeHows(body);
  const cleared = withoutEmptyItems(rest, (text) => lines.some((line) => quotes(text, line)));
  const named = afterMergeText(cleared);
  const unnamed = lines.filter((line) => !quotes(named, line));
  const missing = unnamed.filter(({ number }) => !hows.has(number));
  if (missing.length > 0) return { refusal: refusalOf(missing) };
  return { body: unnamed.length === 0 ? cleared : withItems(cleared, itemsOf(unnamed, hows)) };
}

/**
 * `text` with every ticket key that follows a closing word written as `[ticket]`, so a quoted line completes no ticket. PURE.
 * @param text the text to quote
 * @param keywords the tracker's two words
 */
function quotable(text: string, keywords: Keywords): string {
  return closingMentionsIn(text, keywords).flatMap(({ names }) => names).reduce((quoted, name) => quoted.replaceAll(name, "[ticket]"), text);
}

/**
 * The body without its `After-merge-how:` lines (those in a fence are an example and stay), and the words each gave, by the line's number. PURE.
 * @param body the pull request's body
 */
function takeHows(body: string): { rest: string; hows: ReadonlyMap<number, string> } {
  const hows = new Map<number, string>();
  const kept = linesOf(body).filter(({ text, fenced }) => {
    const found = fenced ? null : HOW_LINE.exec(text);
    if (found !== null && !isEmptyHow(found[2])) hows.set(Number(found[1]), found[2].trim());
    return found === null;
  });
  return { rest: joined(kept), hows };
}

/**
 * Whether the words given for `how` a line is run say nothing: blank, or still a `<...>` placeholder. PURE.
 * @param how the words given
 */
function isEmptyHow(how: string): boolean {
  return how.trim() === "" || PLACEHOLDER.test(how.trim());
}

const joined = (lines: readonly Line[]): string => lines.map(({ text }) => text).join("\n");

/**
 * The body without each item of an After-merge section that quotes a ticket line and leaves its `**How:**` empty, so that line counts as not named. PURE.
 * @param body the pull request's body
 * @param isTicketLine whether a text quotes one of the ticket's lines
 */
function withoutEmptyItems(body: string, isTicketLine: (text: string) => boolean): string {
  const lines = linesOf(body);
  const dropped = new Set(afterMergeSections(lines).flatMap((section) => emptyItemLines(lines, section, isTicketLine)));
  return joined(lines.filter((_, at) => !dropped.has(at)));
}

/**
 * The line ranges of every section whose heading starts "After merge", outside a fence. PURE.
 * @param lines the body's lines
 */
function afterMergeSections(lines: readonly Line[]): Range[] {
  return lines.flatMap(({ text, fenced }, from) => {
    const heading = fenced ? null : AFTER_MERGE_SECTION.exec(text);
    return heading === null ? [] : [{ from, to: sectionEnd(lines, from, heading[1].length) }];
  });
}

/**
 * The indexes of the lines of a section's items that are empty: a top-level bullet with the indented lines under it. PURE.
 * @param lines the body's lines
 * @param section the section's line range
 * @param isTicketLine whether a text quotes one of the ticket's lines
 */
function emptyItemLines(lines: readonly Line[], section: Range, isTicketLine: (text: string) => boolean): number[] {
  return span(section.from + 1, section.to).filter((at) => TOP_BULLET.test(lines[at].text)).flatMap((at) => {
    const next = span(at + 1, section.to).find((under) => !INDENTED.test(lines[under].text)) ?? section.to;
    return isEmptyItem(joined(lines.slice(at, next)), isTicketLine) ? span(at, next) : [];
  });
}

const span = (from: number, to: number): number[] => Array.from({ length: to - from }, (_, offset) => from + offset);

/**
 * Whether an item quotes a ticket line and has an empty `**How:**`. PURE.
 * @param item the item's text
 * @param isTicketLine whether a text quotes one of the ticket's lines
 */
function isEmptyItem(item: string, isTicketLine: (text: string) => boolean): boolean {
  const how = PART_HOW.exec(item)?.[1];
  return how !== undefined && isEmptyHow(how) && isTicketLine(item);
}

/**
 * The text of every "After merge" section of the body. PURE.
 * @param body the pull request's body
 */
function afterMergeText(body: string): string {
  const lines = linesOf(body);
  return afterMergeSections(lines).map(({ from, to }) => joined(lines.slice(from, to))).join("\n");
}

/**
 * The refusal of a create whose body names no "how" for some lines, with the line to add for each. PURE.
 * @param missing the lines with no "how", each with its place in the ticket's After-merge list
 */
function refusalOf(missing: readonly Readonly<{ number: number; quoted: string }>[]): string {
  const each = missing.map(({ number, quoted }) => `  ${number}. "${quoted}"\n     After-merge-how: ${number} — <how this line is run>`);
  return "pr-open: REFUSED -- the body does not say how these After-merge lines of the ticket are run, and the reviewer blocks a pull request that does not. "
    + `Add the line under each to the body, with your words in place of <...>. Nothing was sent to GitHub (HEY-343).\n${each.join("\n")}`;
}

/**
 * The body with the items added: at the end of its own `## After merge: how and by whom` section when it has one, else in a new one at the end. PURE.
 * @param body the pull request's body
 * @param items the part's items, each a quoted line with who and how
 */
function withItems(body: string, items: string): string {
  const lines = linesOf(body);
  const at = lines.findIndex(({ text, fenced }) => !fenced && text.trim() === PART_HEADING);
  if (at === -1) return `${body.trimEnd()}\n\n${PART_HEADING}\n\n${items}\n`;
  const end = sectionEnd(lines, at, 2);
  const before = joined(lines.slice(0, end)).trimEnd();
  const after = joined(lines.slice(end));
  return `${before}${before.endsWith(PART_HEADING) ? "\n\n" : "\n"}${items}\n${after === "" ? "" : `\n${after}`}`;
}

/**
 * The part's items: each line quoted, with who runs it and how. PURE.
 * @param unnamed the lines the body does not name
 * @param hows the words given for each, by the line's number
 */
function itemsOf(unnamed: readonly NumberedRun[], hows: ReadonlyMap<number, string>): string {
  return unnamed.map(({ number, quoted, who }) => `- "${quoted}"\n  - **Who:** ${who}\n  - **How:** ${hows.get(number)}`).join("\n");
}
