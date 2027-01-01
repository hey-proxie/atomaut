// @ts-check
/**
 * The limits on what a brief takes of a document: whole sections only, at most {@link DOCUMENT_BYTES} of one and what is left of {@link ALL_BYTES} of all. PURE.
 */
import type { Bounded, Fence, OpenSection, Section } from "./guidance.types.ts";

export const DOCUMENT_BYTES = 6144;
export const ALL_BYTES = 12_288;

const HEADING = /^#{1,6}[ \t]+(.*)$/;
const FENCE = /^[ \t]*(?:```|~~~)/;

/**
 * The sections of a markdown `document`: the text before its first heading, then each heading with what is under it. A `#` line inside a code fence is no heading. PURE.
 * @param document the document's text
 */
export function sectionsOf(document: string): Section[] {
  const sections: OpenSection[] = [{ name: "the opening text", lines: [] }];
  let isFenced = false;
  for (const line of document.split(/\r?\n/)) {
    isFenced = FENCE.test(line) ? !isFenced : isFenced;
    addLine(sections, line, { isFenced });
  }
  return sections.map(({ name, lines }) => ({ name, text: lines.join("\n").trim() })).filter(({ text }) => text !== "");
}

/** Puts `line` in the last of `sections`, after opening a new one when it is a heading and `isFenced` is false. */
function addLine(sections: OpenSection[], line: string, { isFenced }: Fence): void {
  const heading = isFenced ? null : HEADING.exec(line);
  if (heading !== null) sections.push({ name: heading[1].trim(), lines: [] });
  sections.at(-1)?.lines.push(line);
}

/**
 * The sections that fit, in their order: one too large for what is left is named, and a later one that fits is still taken.
 * @param sections the document's sections
 * @param left the bytes left for this document and those after it
 */
export function bounded(sections: readonly Section[], left: number): Bounded {
  const fitting = fittingOf(sections, Math.min(DOCUMENT_BYTES, left));
  const taken = sections.filter((section) => fitting.has(section));
  const used = taken.reduce((sum, { text }) => sum + Buffer.byteLength(text), 0);
  return { text: taken.map(({ text }) => text).join("\n\n"), omitted: sections.filter((section) => !fitting.has(section)).map(({ name }) => name), left: left - used };
}

/** The `sections` taken into `room` bytes, each in turn while it fits. PURE. */
function fittingOf(sections: readonly Section[], room: number): ReadonlySet<Section> {
  const fitting = new Set<Section>();
  let free = room;
  for (const section of sections) free -= take(fitting, section, free);
  return fitting;
}

/** Takes `section` into `fitting` when it fits in `free` bytes, and answers the bytes it used. */
function take(fitting: Set<Section>, section: Section, free: number): number {
  const bytes = Buffer.byteLength(section.text);
  if (bytes > free) return 0;
  fitting.add(section);
  return bytes;
}
