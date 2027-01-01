// @ts-check
/**
 * The limits on what a brief takes of a document: whole sections only, at most {@link DOCUMENT_BYTES} of one and what is left of {@link ALL_BYTES} of all. PURE.
 */
import type { Bounded, Fence, Fitting, OpenSection, Section } from "./guidance.types.ts";

export const DOCUMENT_BYTES = 6144;
export const ALL_BYTES = 12_288;

const HEADING = /^(#{1,6})[ \t]+(.*)$/;
const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})(.*)$/;

/**
 * The sections of a markdown `document`: the text before its first heading, then each heading with what is under it. A `#` line inside a code fence is no heading. PURE.
 * @param document the document's text
 */
export function sectionsOf(document: string): Section[] {
  const sections: OpenSection[] = [{ name: "the opening text", lines: [] }];
  let fence = "";
  for (const line of document.split(/\r\n?|\n/)) {
    addLine(sections, line, { isFenced: fence !== "" });
    fence = fenceAfter(fence, line);
  }
  return sections.map(({ name, level, lines }) => ({ name, level, text: lines.join("\n").trim() })).filter(({ text }) => text !== "");
}

/** Puts `line` in the last of `sections`, after opening a new one when it is a heading and `isFenced` is false. */
function addLine(sections: OpenSection[], line: string, { isFenced }: Fence): void {
  const heading = isFenced ? null : HEADING.exec(line);
  if (heading !== null) sections.push({ name: heading[2].trim(), level: heading[1].length, lines: [] });
  sections.at(-1)?.lines.push(line);
}

/** The fence that is `open` or not after `line`: a fence closes only on its own character, at least as long, with nothing after it. PURE. */
function fenceAfter(open: string, line: string): string {
  const [, marks = "", rest = ""] = FENCE.exec(line) ?? [];
  if (open === "") return marks;
  return marks.startsWith(open) && rest.trim() === "" ? "" : open;
}

/**
 * The sections that fit, in their order: one too large for what is left is named with its subsections, which would read wrong without it, and a later one that fits is still taken.
 * @param sections the document's sections
 * @param left the bytes left for this document and those after it
 */
export function bounded(sections: readonly Section[], left: number): Bounded {
  const taken = fittingOf(sections, Math.min(DOCUMENT_BYTES, left));
  const held = sections.filter((section) => taken.has(section));
  const used = held.reduce((sum, { text }) => sum + Buffer.byteLength(text), 0);
  return { text: held.map(({ text }) => text).join("\n\n"), omitted: sections.filter((section) => !taken.has(section)).map(({ name }) => name), left: left - used };
}

/** The `sections` taken into `room` bytes, each in turn while it fits. PURE. */
function fittingOf(sections: readonly Section[], room: number): ReadonlySet<Section> {
  let fitting: Fitting = { taken: new Set(), free: room, dropped: Infinity };
  for (const section of sections) fitting = fittedWith(fitting, section);
  return fitting.taken;
}

/** What is taken once `section` has been tried against `fitting`: taken when it fits and is under no section that was left out. */
function fittedWith(fitting: Fitting, section: Section): Fitting {
  const level = section.level ?? Infinity;
  if (level > fitting.dropped) return fitting;
  const bytes = Buffer.byteLength(section.text);
  if (bytes > fitting.free) return { ...fitting, dropped: level };
  return { taken: new Set([...fitting.taken, section]), free: fitting.free - bytes, dropped: Infinity };
}
