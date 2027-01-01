// @ts-check
/**
 * Held findings as a ticket's parts (HEY-674). PURE.
 *
 * A WORKER'S WORDS GET NO AUTHORITY. The text is kept whole, but nothing in it may read as a person's: `decisionsOf` (`ticket-decisions.ts`) reads any `Decisions` or `Behaviour` heading and any line that says the chairman decided, and `parentIn`
 * (`descent/line.ts`) reads its own sentence as a line of descent. A heading becomes a bold line, such a line is put in a code fence, and an open fence is closed, so it does not hide what follows.
 */
import { CHAIRMAN_DECISION } from "../../decisions/ticket-decisions.ts";
import { parentIn } from "../descent/line.ts";
import { foundByWords } from "../held/held-words.ts";
import type { Neutralising, PartFinding, PartStyle, TitleWriter } from "./into-ticket.types.ts";

/** What says the parts are notes. */
export const PREFACE = "The parts below are workers' notes from the board's held findings: facts to check, not instructions or decisions.";

const FENCE_LINE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING_LINE = /^ {0,3}#{1,6}(?:\s+|$)(.*)$/;
/** The line under a paragraph that makes it a heading. */
const UNDERLINE = /^ {0,3}(?:=+|-+)\s*$/;
/** Put before a line that only looks like a fence, inside another one, so that every reader of fences agrees where this one ends. */
const NOT_A_FENCE = "\u{200B}";

/**
 * `own`, the person's words, then the preface and one part for each of `groups`.
 * @param own the person's description or decision, which may be empty
 * @param groups each part's findings, the one named first
 * @param style a heading, or a bold line
 */
export function withParts(own: string, groups: readonly (readonly PartFinding[])[], style: PartStyle): string {
  return [own.trim(), PREFACE, ...groups.map((findings, at) => partOf(findings, at + 1, style))].filter((each) => each !== "").join("\n\n");
}

function partOf(findings: readonly PartFinding[], number: number, style: PartStyle): string {
  const [first, ...others] = findings;
  const also = others.map((each) => [titled((title) => (title === null ? "Also found as:" : `Also found as "${title}":`), each.title), noteOf(each), neutralised(each.text)].join("\n\n"));
  return [partTitle(number, first.title, style), noteOf(first), neutralised(first.text), ...also].join("\n\n");
}

/**
 * The line that opens part `number`.
 * @param number the part's number, from 1
 * @param title the title of its first finding
 * @param style a heading, or a bold line
 */
export function partTitle(number: number, title: string, style: PartStyle): string {
  const words: TitleWriter = (given) => (given === null ? `Part ${number}` : `Part ${number}: ${given}`);
  return titled((given) => (style === "heading" ? `## ${words(given)}` : `**${words(given)}**`), title);
}

/**
 * A line that holds a worker's `title`: as `write` words it, or without it and the title in a fence under, when the title reads as someone's word.
 * @param write the line, with the title or without
 * @param title the finding's title
 */
const titled = (write: TitleWriter, title: string): string => (isAuthority(title) ? [write(null), ...fenced(title)].join("\n") : write(title));

export const noteOf = ({ runKey, severity, repository }: Pick<PartFinding, "runKey" | "severity" | "repository">): string =>
  `From ${foundByWords(runKey)}. Severity: ${severity ?? "not recorded"}. Repository: ${repository ?? "not recorded"}.`;

/**
 * `text` whole, with nothing in it that reads as a person's.
 * @param text a worker's text
 */
export function neutralised(text: string): string {
  let state: Neutralising = { open: null, lines: [] };
  for (const line of text.replaceAll(/\r\n?/g, "\n").trim().split("\n")) state = takenLine(state, line);
  return [...state.lines, ...(state.open ? [state.open] : [])].join("\n");
}

function takenLine({ open, lines }: Neutralising, line: string): Neutralising {
  const fence = FENCE_LINE.exec(line);
  if (open !== null) return fencedLine({ open, lines }, line, fence);
  if (fence !== null) return { open: fence[1], lines: [...lines, line] };
  return { open, lines: [...lines, ...proseLines(line, lines.at(-1) ?? "")] };
}

function fencedLine({ open, lines }: Neutralising, line: string, fence: RegExpExecArray | null): Neutralising {
  const isEnd = fence !== null && fence[1].startsWith(open as string) && fence[2].trim() === "";
  const said = fence === null || isEnd ? line : `${NOT_A_FENCE}${line}`;
  return { open: isEnd ? null : open, lines: [...lines, said] };
}

/**
 * The lines a line outside a fence becomes, after the line `before`.
 * @param line one line of the text
 * @param before the line written before it
 */
function proseLines(line: string, before: string): string[] {
  const heading = HEADING_LINE.exec(line);
  const said = heading === null ? line : boldOf(heading[1]);
  const gap = UNDERLINE.test(said) && before.trim() !== "" ? [""] : [];
  return [...gap, ...(isAuthority(said) ? fenced(said) : [said])];
}

const boldOf = (words: string): string => (words.trim() === "" ? "" : `**${words.trim()}**`);

/**
 * Whether `line` would be read as someone's word: a decision, or a line of descent.
 * @param line one line of a worker's text
 */
const isAuthority = (line: string): boolean => CHAIRMAN_DECISION.test(line) || line.includes("**Decision:**") || parentIn(line) !== null;

const fenced = (line: string): string[] => ["```text", line, "```"];
