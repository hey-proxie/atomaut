// @ts-check
import { bulletPaths } from "./overlap.ts";

/** One step of a plan: its number, its title as the plan words it (empty when the plan gives none), the plan's text for it, and the paths its section lists (none for a row). */
export type StepSection = Readonly<{ step: number; title: string; text: string; paths: readonly string[] }>;

/** One step of a plan as the board's run detail lists it (A11-219): its number and its title. */
export type PlannedStep = Readonly<{ n: number; title: string }>;

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const STEP_HEADING = /^step\s+(\d{1,2})\b/i;
const STEPS_SECTION = /^(?:the\s+)?steps\b/i;
const FENCE = /^\s*(```|~~~)/;
const ROW_STEP = /^\**\s*(?:step\s+(\d{1,2})\b|(\d{1,2})(?:\.(?=\s|\*|$)|\**$))/i;
const HEADING_TITLE = /^step\s+\d{1,2}\b(?:\s+of\s+\d{1,2}\b)?\s*(?:[:\u2014\u2013-]\s*)?/i;
const SHALLOWEST_STEP_HEADING = 2;
const DEEPEST_STEP_HEADING = 4;

/** A line of the plan that is outside every code fence, with its place in the text. */
type PlanLine = Readonly<{ index: number; line: string }>;

/**
 * A title as the page shows it: without the bold marks a plan puts round a step's number or name, and without the separators left at its ends. PURE.
 * @param text the title as the plan writes it
 */
const tidyTitle = (text: string): string => text.replace(/\*\*|__/g, "").replace(/^[\s:\u2014\u2013.-]+|\s+$/g, "");

/**
 * The title a step heading gives: its text after `Step <N>`, an optional `of <M>` and a separator, or "" for a heading that is only the step's number. PURE.
 * @param line the line of the plan, a step heading or not
 */
const headingTitleOf = (line: string): string => tidyTitle((headingOf(line)?.text ?? "").replace(HEADING_TITLE, ""));

/**
 * The heading a line is, as its level and text, or null for a line that is no heading.
 * @param line the line of the plan
 */
function headingOf(line: string): { level: number; text: string } | null {
  const found = HEADING.exec(line);
  return found === null ? null : { level: found[1].length, text: found[2] };
}

/**
 * The cells of a table row, without the outer bars; a bar inside a cell is written `\|`.
 * @param row the table row
 */
const cellsOf = (row: string): string[] => row.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim());

/**
 * The paths each step section of a plan lists, by step number: only a section that lists any is there. Empty for a plan whose steps list none, or that has none (a row declares no paths). PURE.
 * The overlap guard holds the paths of the run's current step, not the whole plan's.
 * @param markdown the plan's text
 */
export function stepPathsOf(markdown: string): Record<string, string[]> {
  return Object.fromEntries(stepSectionsOf(markdown).filter(({ paths }) => paths.length > 0).map(({ step, paths }) => [String(step), [...paths]]));
}

/**
 * The step sections of a plan, in step order: its step headings, or, when it has none, the rows of its steps table. A plan that numbers its steps some other way has none. PURE.
 * @param markdown the plan's text
 */
export function stepSectionsOf(markdown: string): StepSection[] {
  const headings = headingSections(markdown);
  return (headings.length > 0 ? headings : rowSections(markdown)).sort((a, b) => a.step - b.step);
}

/**
 * The step sections written as headings: each runs to the next heading of the same or a higher level, with the paths its bullets list. The first section of a number is the step's.
 * @param markdown the plan's text
 */
function headingSections(markdown: string): StepSection[] {
  const all = markdown.split(/\r?\n/);
  const lines = unfenced(markdown);
  const sections = new Map<number, StepSection>();
  lines.forEach((entry, at) => {
    const heading = stepHeadingOf(entry.line);
    if (heading !== null && !sections.has(heading.step)) sections.set(heading.step, sectionAt({ all, lines, at, entry, heading }));
  });
  return [...sections.values()];
}

function sectionAt({ all, lines, at, entry, heading }: { all: string[]; lines: PlanLine[]; at: number; entry: PlanLine; heading: { level: number; step: number } }): StepSection {
  const next = lines.slice(at + 1).find((later) => {
    const after = headingOf(later.line);
    return after !== null && after.level <= heading.level;
  });
  const end = next?.index ?? all.length;
  const listed = lines.filter((inside) => inside.index > entry.index && inside.index < end).map((inside) => inside.line);
  return { step: heading.step, title: headingTitleOf(entry.line), text: all.slice(entry.index, end).join("\n").trimEnd(), paths: bulletPaths(listed) };
}

/**
 * The step a line heads, with the heading's level, or null for a line that is no step heading: its text begins `Step <N>`, and its level is 2 to 4.
 * Planners are told to write a step as a heading of this shape (`worker-files.ts`).
 * @param line the line of the plan
 */
function stepHeadingOf(line: string): { level: number; step: number } | null {
  const heading = headingOf(line);
  const numbered = heading === null ? null : STEP_HEADING.exec(heading.text);
  if (heading === null || numbered === null) return null;
  return heading.level >= SHALLOWEST_STEP_HEADING && heading.level <= DEEPEST_STEP_HEADING ? { level: heading.level, step: Number(numbered[1]) } : null;
}

/**
 * The lines of `markdown` that are not in a code fence, and not the fence lines themselves.
 * @param markdown the plan's text
 */
function unfenced(markdown: string): PlanLine[] {
  const lines: PlanLine[] = [];
  let fenced = false;
  markdown.split(/\r?\n/).forEach((line, index) => {
    if (FENCE.test(line)) fenced = !fenced;
    else if (!fenced) lines.push({ index, line });
  });
  return lines;
}

/**
 * The step sections written as rows of a table under a heading named `Steps` or `The steps`: the table's header, its rule line and the row make the step's text.
 * The rows are read as `plan-step-count.ts` reads them. A row declares no paths: the plan's own `## Paths` is the only list a plan with rows has.
 * @param markdown the plan's text
 */
function rowSections(markdown: string): StepSection[] {
  const sections = new Map<number, StepSection>();
  let scan: RowScan = { under: false, header: [] };
  for (const { line } of unfenced(markdown)) scan = noteRowLine(line, scan, sections);
  return [...sections.values()];
}

type RowScan = { under: boolean; header: string[] };

function noteRowLine(line: string, scan: RowScan, sections: Map<number, StepSection>): RowScan {
  const heading = headingOf(line);
  if (heading !== null) return { under: STEPS_SECTION.test(heading.text), header: [] };
  if (!scan.under || !line.trimStart().startsWith("|")) return scan;
  if (scan.header.length < 2) return { ...scan, header: [...scan.header, line] };
  const step = rowStepOf(line);
  if (step !== null && !sections.has(step)) sections.set(step, { step, title: rowTitleOf(line), text: [...scan.header, line].join("\n"), paths: [] });
  return scan;
}

/**
 * The title a step row gives: the rest of its first cell after the step's number, else its second cell, or "" for a row with neither. PURE.
 * @param row the table row
 */
function rowTitleOf(row: string): string {
  const [first = "", second = ""] = cellsOf(row);
  const rest = tidyTitle(first.slice(ROW_STEP.exec(first)?.[0].length ?? 0));
  return rest === "" ? tidyTitle(second) : rest;
}

/**
 * The step a table row is, from its first cell: `1. The plugin`, `**2.** Identity` or `Step 3 Reviews`; null for a row that is no step.
 * @param row the table row
 */
function rowStepOf(row: string): number | null {
  const found = ROW_STEP.exec(cellsOf(row)[0] ?? "");
  return found === null ? null : Number(found[1] ?? found[2]);
}

/**
 * The plan's text for step `step`, or null when the plan has no such step section. PURE.
 * The reviewer is given the section of the step a partial pull request finishes.
 * @param markdown the plan's text
 * @param step the number of the step
 */
export function stepSectionText(markdown: string, step: number): string | null {
  return stepSectionsOf(markdown).find((section) => section.step === step)?.text ?? null;
}

/**
 * The numbered steps of a plan with their titles, in step order (A11-219): what the board's run detail lists as "what it will do". A step the plan gives no title is listed under `Step <N>`.
 * Empty for a plan with no numbered steps. PURE.
 * @param markdown the plan's text
 */
export function planStepList(markdown: string): PlannedStep[] {
  return stepSectionsOf(markdown).map(({ step, title }) => ({ n: step, title: title === "" ? `Step ${step}` : title }));
}
