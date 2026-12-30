// @ts-check

/**
 * The plan section that names each line of the ticket a plan reads narrower (HEY-452): its form, and the check that it quotes lines the ticket holds. The board writes each into the ticket's Decisions before the
 * building run, so the reviewer's declared-gaps rule can accept the gap.
 */
import { contractOf } from "../brief-text/ticket-lines/done-when.ts";
import { linesOf, sectionEnd, withoutDecisions } from "../decisions/ticket-decisions.ts";
import type { Line } from "../decisions/ticket-decisions.types.ts";
import type { DraftNarrowing, FieldRead, Narrowing, PlannedNarrowings, SectionDrafts } from "./narrowed-lines.types.ts";

/** The plan section the planner names its narrowings in. */
export const NARROWED_HEADING = "## Narrowed lines";

/** The longest a `Reads:` or `Why:` field may be. */
export const FIELD_CHARS = 400;

const SECTION = /^##(?!#)\s+narrowed\s+lines\s*$/i;
/** An entry's bullet: the quoted line in a code span of any number of backticks, and nothing after it. */
const ENTRY = /^ ?[-*]\s+(`+)\s?(.+?)\s?\1\s*$/;
const FIELD = /^\s{2,}[-*]\s+(Reads|Why):\s*(.*?)\s*$/;
const BULLET = /^\s*(?:[-*]|\d+\.)\s+(?:\[[ x]\]\s+)?(.*)$/;
const HEADING = /^#{1,6}\s/;
const SENTENCE_END = /[.!?]/;
/** What follows a sentence's end: a space and no lower-case letter, so `e.g. a batch` is one sentence. */
const NEXT_SENTENCE = /^\s+[^\sa-z]/;
const SECTION_LEVEL = 2;

/**
 * The narrowings the plan's files name, checked against the ticket's `description` as the planner read it, or why the plan is refused. The same line named twice with the same reading is one entry. PURE.
 * @param plans the texts of the plan files
 * @param description the ticket's description, as the planner read it
 */
export function plannedNarrowings(plans: readonly string[], description: string): PlannedNarrowings {
  const narrowings: Narrowing[] = [];
  const sections = plans.map(draftsOf);
  for (const section of sections) {
    const defect = "refusal" in section ? section.refusal : addAll(narrowings, section.drafts, description);
    if (defect !== null) return { refusal: `the plan's \`${NARROWED_HEADING}\` section is not one the board can write: ${defect}` };
  }
  return { narrowings };
}

/** The entries of the section in `plan`, or why a line of it is none of the form. PURE. */
function draftsOf(plan: string): SectionDrafts {
  const drafts: DraftNarrowing[] = [];
  const filled = sectionLines(plan).filter(({ text }) => text.trim() !== "");
  for (const { text } of filled) {
    const refusal = readLine(text.trimEnd(), drafts);
    if (refusal !== null) return { refusal };
  }
  return { drafts };
}

/** The lines under each `## Narrowed lines` heading of `plan`, outside a fence. PURE. */
function sectionLines(plan: string): Line[] {
  const lines = linesOf(plan);
  return lines.flatMap(({ text, fenced }, at) => (!fenced && SECTION.test(text.trimEnd()) ? lines.slice(at + 1, sectionEnd(lines, at, SECTION_LEVEL)) : []));
}

/** Adds what `text` says to `drafts`, or says why it is no line of the section's form. */
function readLine(text: string, drafts: DraftNarrowing[]): string | null {
  const entry = ENTRY.exec(text);
  if (entry !== null) {
    drafts.push({ line: entry[2].trim() });
    return null;
  }
  return readField({ text, draft: drafts.at(-1) });
}

/** Adds the `Reads:` or `Why:` that `text` gives to `draft`, the entry above it, or says why it cannot. */
function readField({ text, draft }: FieldRead): string | null {
  const [, label, value] = FIELD.exec(text) ?? [];
  const name = label === "Reads" ? "reads" : "why";
  if (label === undefined || draft === undefined || draft[name] !== undefined) return `"${text.trim()}" is neither a quoted line nor its one-line \`Reads:\` or \`Why:\``;
  Object.assign(draft, { [name]: value });
  return null;
}

/** Adds each of `drafts` to `narrowings`, or says why one is not an entry the board can write on a ticket with `description`. */
function addAll(narrowings: Narrowing[], drafts: readonly DraftNarrowing[], description: string): string | null {
  for (const draft of drafts) {
    const defect = defectOf(draft, description) ?? addOnce(narrowings, draft as Narrowing);
    if (defect !== null) return defect;
  }
  return null;
}

/** Why `draft` is not an entry the board can write on a ticket with `description`, or null when it is one. PURE. */
function defectOf(draft: DraftNarrowing, description: string): string | null {
  const field = fieldDefect("Reads", draft.reads) ?? fieldDefect("Why", draft.why);
  if (field !== null) return `"${draft.line}" ${field}`;
  return holdsLine(description, draft.line) ? null : `the ticket holds no whole sentence or bullet "${draft.line}" in its Done-when or Acceptance`;
}

/** Why the field `name` with `value` cannot be written, or null. PURE. */
function fieldDefect(name: string, value: string | undefined): string | null {
  if (!value) return `has no \`${name}:\``;
  return value.length > FIELD_CHARS ? `has a \`${name}:\` over ${FIELD_CHARS} characters` : null;
}

/** Adds `narrowing` to `narrowings` unless its line is there already; two readings of one line are a defect. */
function addOnce(narrowings: Narrowing[], narrowing: Narrowing): string | null {
  const same = narrowings.find(({ line }) => loose(line) === loose(narrowing.line));
  if (same === undefined) narrowings.push(narrowing);
  return same === undefined || same.reads === narrowing.reads ? null : `"${narrowing.line}" is named twice with two readings`;
}

/**
 * Whether `line` is a whole sentence or bullet of the ticket's contract (its Done-when and Acceptance), or, on a ticket with neither section, of its description outside its Decisions. PURE.
 * @param description the ticket's description
 * @param line the quoted line
 */
export function holdsLine(description: string, line: string): boolean {
  const source = contractOf(description) ?? withoutDecisions(description);
  const wanted = loose(line);
  const quotable = unitsOf(source).flatMap((unit) => [unit, ...sentencesOf(unit)]);
  return wanted !== "" && quotable.some((each) => loose(each) === wanted);
}

/** `text` with its white space compared loosely and no closing full stop; its words as they are. PURE. */
const loose = (text: string): string => text.replaceAll(/\s+/g, " ").trim().replace(/\.$/, "");

/** The bullets and paragraphs of `text`, each joined to one line: what a quote may be a whole one of. Headings and fenced lines are none. PURE. */
function unitsOf(text: string): string[] {
  const lines = linesOf(text);
  const starts = lines.flatMap((line, at) => (isStart(lines, at) ? [at] : []));
  return starts.map((start) => unitFrom(lines, start));
}

/** Whether a unit starts at `at` of `lines`: a bullet, or a line that follows none it could go on with. PURE. */
function isStart(lines: readonly Line[], at: number): boolean {
  if (isBreak(lines[at])) return false;
  return at === 0 || isBreak(lines[at - 1]) || BULLET.test(lines[at].text);
}

/** The unit that starts at `start` of `lines`: its first line without a bullet marker, and each line that goes on with it. PURE. */
function unitFrom(lines: readonly Line[], start: number): string {
  const end = lines.findIndex((line, at) => at > start && (isBreak(line) || BULLET.test(line.text)));
  const [first, ...rest] = lines.slice(start, end === -1 ? lines.length : end).map(({ text }) => text);
  return [BULLET.exec(first)?.[1] ?? first, ...rest].join(" ");
}

/** Whether no unit goes on past this line: its `text` is blank or a heading, or a fence holds it (`fenced`). PURE. */
const isBreak = ({ text, fenced }: Line): boolean => fenced || text.trim() === "" || HEADING.test(text);

/** The sentences of `unit`: it is cut after each of {@link sentenceEndsOf}. PURE. */
function sentencesOf(unit: string): string[] {
  const sentences: string[] = [];
  let from = 0;
  for (const at of sentenceEndsOf(unit)) {
    sentences.push(unit.slice(from, at + 1));
    from = at + 1;
  }
  return [...sentences, unit.slice(from)];
}

/** Where the sentences of `unit` end: each `.`, `!` or `?` that a space and then no lower-case letter follow, outside a code span. PURE. */
function sentenceEndsOf(unit: string): number[] {
  let isInCode = false;
  return Array.from({ length: unit.length }, (_, at) => at).filter((at) => {
    if (unit[at] === "`") isInCode = !isInCode;
    return !isInCode && SENTENCE_END.test(unit[at]) && NEXT_SENTENCE.test(unit.slice(at + 1));
  });
}
