// @ts-check
import type { AfterMergeNaming } from "../../plugins/contracts/after-merge-naming.types.ts";
import { partialStepOf, type PlanStep } from "../board-view/plan-steps.ts";
import { afterMergeLines } from "../brief-text/done-when.ts";
import type { Keywords } from "../ticket-source/source.ts";
import { FENCE, linesOf, sectionEnd, span, type Line } from "../decisions/ticket-decisions.ts";
import { closingMentionsIn } from "../ticket-source/ticket-references.ts";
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
const HOW_LINE = /^\s*(?:[-*]\s+)?After-merge-how:[ \t]*(\d+)[ \t]*(?:—|–|--|-|:)?([^]*)$/;
const TOP_BULLET = /^[-*]\s/;
const INDENTED = /^\s+\S/;
const PART_HOW = /\*\*How:\*\*([\s\S]*)$/;
const PLACEHOLDER = /^<[^<>]*>$/;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;
const BULLET_AND_LABEL = /^(?:[-*+](?:\s+|$))?(?:\*\*(?:Who|How):\*\*)?/;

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
 * With no such lines, an After-merge section that holds nothing is refused in a partial pull request, and its heading is taken out of any other (HEY-363). PURE.
 * @param body the pull request's body
 * @param runs the ticket's After-merge lines, each with who runs it
 * @param keywords the tracker's two words
 */
export function withAfterMergePart(body: string, runs: readonly AfterMergeRun[], keywords: Keywords): { body: string } | { refusal: string } {
  if (runs.length === 0) return withoutEmptySections(body);
  const lines = runs.map((run, at) => ({ ...run, number: at + 1, quoted: quotable(run.line, keywords) }));
  const quotes = (text: string, { quoted }: NumberedRun): boolean => lineKey(quotable(text, keywords)).includes(lineKey(quoted));
  const { rest, hows } = takeHows(body);
  const cleared = withoutEmptyItems(rest, (text) => lines.some((line) => quotes(text, line)));
  const unnamed = unnamedIn(cleared, lines, { hows, quotes });
  const missing = unnamed.filter(({ number }) => !hows.has(number));
  if (missing.length > 0) return { refusal: refusalOf(missing) };
  return { body: unnamed.length === 0 ? cleared : withItems(cleared, itemsOf(unnamed, hows)) };
}

/**
 * The body of a pull request whose ticket has no After-merge lines: every After-merge section that holds nothing is taken out, and refused when the body names the step it finishes, since a later step checks that one. PURE.
 * @param body the pull request's body
 */
function withoutEmptySections(body: string): { body: string } | { refusal: string } {
  const lines = linesOf(body);
  const empty = afterMergeSections(lines).filter((section) => holdsNothing(joined(lines.slice(section.from + 1, section.to))));
  if (empty.length === 0) return { body };
  const step = partialStepOf(body);
  if (step !== null) return { refusal: emptyRefusalOf(step) };
  return { body: joined(lines.filter((_, at) => !empty.some(({ from, to }) => at >= from && at < to))) };
}

/**
 * Whether the text under a heading says nothing: only blank lines, HTML comments, `<...>` placeholders, and bullets or `**Who:**` and `**How:**` labels with no words. PURE.
 * @param text the section's text under its heading
 */
function holdsNothing(text: string): boolean {
  return text.replace(HTML_COMMENT, "").split("\n").every((line) => isEmptyHow(line.trim().replace(BULLET_AND_LABEL, "")));
}

/**
 * The refusal of a partial pull request whose After-merge section holds nothing. PURE.
 * @param at the step the body says it finishes
 * @param at.step its number
 * @param at.of how many steps there are
 */
function emptyRefusalOf({ step, of }: PlanStep): string {
  return `pr-open: REFUSED -- the body's "After merge: how and by whom" section is empty, and this pull request is partial (step ${step} of ${of}). `
    + "Write under it how, and by whom, the later step checks this one. Nothing was sent to GitHub (HEY-363).";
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
 * The body without its `After-merge-how:` lines and the indented lines they wrap onto (those in a fence are an example and stay), and the words each gave, by the line's number. PURE.
 * @param body the pull request's body
 */
function takeHows(body: string): { rest: string; hows: ReadonlyMap<number, string> } {
  const lines = linesOf(body);
  const given = lines.flatMap((_, at) => givenAt(lines, at));
  const taken = new Set(given.flatMap(({ indexes }) => indexes));
  const hows = new Map(given.filter(({ how }) => !isEmptyHow(how)).map(({ number, how }) => [number, how]));
  return { rest: joined(lines.filter((_, at) => !taken.has(at))), hows };
}

/**
 * What the line at `at` gives, when it is an `After-merge-how:` line: the number, the words and the indexes it takes. PURE.
 * @param lines the body's lines
 * @param at the index of the line read
 */
function givenAt(lines: readonly Line[], at: number): { number: number; how: string; indexes: number[] }[] {
  const found = lines[at].fenced ? null : HOW_LINE.exec(lines[at].text);
  if (found === null) return [];
  const end = itemEnd(lines, at, lines.length);
  const how = [found[2], ...lines.slice(at + 1, end).map(({ text }) => text)].map((words) => words.trim()).join(" ").trim();
  return [{ number: Number(found[1]), how, indexes: span(at, end) }];
}

/**
 * The index past the item that starts at `at`: the first line under it that is not indented, or is another `After-merge-how:` line. PURE.
 * @param lines the body's lines
 * @param at the index the item starts at
 * @param to the index no item passes
 */
function itemEnd(lines: readonly Line[], at: number, to: number): number {
  return span(at + 1, to).find((under) => !INDENTED.test(lines[under].text) || HOW_LINE.test(lines[under].text)) ?? to;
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
  const empty = partItems(lines).filter(({ text, how }) => how !== undefined && isEmptyHow(how) && isTicketLine(text));
  const dropped = new Set(empty.flatMap(({ indexes }) => indexes));
  return joined(lines.filter((_, at) => !dropped.has(at)));
}

/**
 * Every item of the After-merge sections, a top-level bullet with the indented lines under it: its indexes, its text and the words after its `**How:**`, if it has one. PURE.
 * @param lines the body's lines
 */
function partItems(lines: readonly Line[]): { indexes: number[]; text: string; how: string | undefined }[] {
  return afterMergeSections(lines).flatMap(({ from, to }) => span(from + 1, to).filter((at) => TOP_BULLET.test(lines[at].text)).map((at) => {
    const end = itemEnd(lines, at, to);
    const text = joined(lines.slice(at, end));
    return { indexes: span(at, end), text, how: PART_HOW.exec(text)?.[1] };
  }));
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
 * The lines the body does not name. A line with words given for it is named only by an item that has its own `**How:**`, so those words are never dropped for a bare quote. PURE.
 * @param body the pull request's body
 * @param lines the ticket's lines
 * @param read what is read against the body
 * @param read.hows the words given, by the line's number
 * @param read.quotes whether a text quotes a line
 */
function unnamedIn(body: string, lines: readonly NumberedRun[], { hows, quotes }: { hows: ReadonlyMap<number, string>; quotes: (text: string, line: NumberedRun) => boolean }): NumberedRun[] {
  const read = linesOf(body);
  const quoted = afterMergeSections(read).map(({ from, to }) => joined(read.slice(from, to))).join("\n");
  const answered = partItems(read).filter(({ how }) => how !== undefined).map(({ text }) => text).join("\n");
  return lines.filter((line) => !quotes(hows.has(line.number) ? answered : quoted, line));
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
  if (at === -1) return `${withFenceClosed(body).trimEnd()}\n\n${PART_HEADING}\n\n${items}\n`;
  const end = sectionEnd(lines, at, 2);
  const before = joined(lines.slice(0, end)).trimEnd();
  const after = joined(lines.slice(end));
  return `${before}${before.endsWith(PART_HEADING) ? "\n\n" : "\n"}${items}\n${after === "" ? "" : `\n${after}`}`;
}

/**
 * The body with a code fence it leaves open closed, so what is added after it does not render as code. PURE.
 * @param body the pull request's body
 */
function withFenceClosed(body: string): string {
  const edges = body.split("\n").flatMap((text) => FENCE.exec(text)?.[1] ?? []);
  return edges.length % 2 === 0 ? body : `${body.trimEnd()}\n${edges.at(-1)}`;
}

/**
 * The part's items: each line quoted, with who runs it and how. PURE.
 * @param unnamed the lines the body does not name
 * @param hows the words given for each, by the line's number
 */
function itemsOf(unnamed: readonly NumberedRun[], hows: ReadonlyMap<number, string>): string {
  return unnamed.map(({ number, quoted, who }) => `- "${quoted}"\n  - **Who:** ${who}\n  - **How:** ${hows.get(number)}`).join("\n");
}

/**
 * The ticket's After-merge lines that no After-merge section of the body quotes, each with the part `pr:open` would write for it (HEY-343). PURE.
 * @param body the pull request's body
 * @param runs the ticket's After-merge lines, each with who runs it
 * @param keywords the tracker's two words
 */
export function unquotedAfterMergeLines(body: string, runs: readonly AfterMergeRun[], keywords: Keywords): { line: string; part: string }[] {
  const read = linesOf(body);
  const quoted = lineKey(quotable(afterMergeSections(read).map(({ from, to }) => joined(read.slice(from, to))).join("\n"), keywords));
  return runs.map((run, at) => ({ ...run, number: at + 1, quoted: quotable(run.line, keywords) }))
    .filter((line) => !quoted.includes(lineKey(line.quoted)))
    .map((line) => ({ line: line.quoted, part: `${PART_HEADING}\n\n${itemsOf([line], new Map([[line.number, "<how it is run>"]]))}` }));
}

const WHO_OR_HOW = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*|__)?(?:Who|How):/i;
const ITEM_START = /^(?:[-*+]|\d+[.)])\s/;
const HOW_LABEL = /\bHow\b[^:.\n]{0,60}:/;
const NONE_STATED = /^\s*(?:[-*+]\s+)?(?:\*\*|__|_)?none\b(?![^\n]*<[^<>\n]*>)/i;

/** Whether `body` has an After-merge section, outside a fence. PURE. */
export const hasAfterMergeSection = (body: string): boolean => afterMergeSections(linesOf(body)).length > 0;

/**
 * The first line of each item of an After-merge section that lacks a filled `Who:` or `How:`; a section that states `None — <why>` lacks nothing. PURE.
 * @param body the pull request's body
 */
export function unfilledAfterMergeItems(body: string): string[] {
  const lines = linesOf(body);
  return afterMergeSections(lines).flatMap(({ from, to }) => unfilledIn(lines.slice(from + 1, to), lines[from].text));
}

/** The items of the section `under` the heading `heading` that lack who or how, a label above the first item counting for each. PURE. */
function unfilledIn(under: readonly Line[], heading: string): string[] {
  const whole = joined(under);
  if (NONE_STATED.test(whole.replace(HTML_COMMENT, "").trim())) return [];
  const items = sectionItems(under);
  const lead = whole.slice(0, whole.indexOf(items[0]));
  const lacks = (item: string): boolean => {
    const isUnnamed = isEmptyHow(labelled(item, "Who")) && isEmptyHow(labelled(lead, "Who"));
    return isUnnamed || (isEmptyHow(labelled(item, "How")) && !HOW_LABEL.test(lead));
  };
  return items.filter(lacks).map((item) => item.trim().split("\n")[0] || heading);
}

/**
 * The items of one After-merge section, each a bullet with what follows it; an item that is only a `Who:` or `How:` label belongs to the one before, and a section with no bullet is one item. PURE.
 * @param lines the section's lines, its heading left out
 */
function sectionItems(lines: readonly Line[]): string[] {
  const starts = lines.flatMap(({ text, fenced }, at) => (!fenced && ITEM_START.test(text) && !WHO_OR_HOW.test(text) ? [at] : []));
  if (starts.length === 0) return [joined(lines)];
  return starts.map((from, at) => joined(lines.slice(from, starts[at + 1] ?? lines.length)));
}

/** The words after the `label` (`Who:` or `How:`) in `item`, up to the next label, or "" for none. PURE. */
function labelled(item: string, label: "Who" | "How"): string {
  const found = new RegExp(`(?:\\*\\*|__)?\\b${label}\\b[^:.\\n]{0,60}:(?:\\*\\*|__)?([\\s\\S]*?)(?=(?:\\*\\*|__)?\\b(?:Who|How)\\b[^:.\\n]{0,60}:|$)`).exec(item);
  return (found?.[1] ?? "").replace(HTML_COMMENT, "").trim();
}
