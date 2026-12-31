// @ts-check
/**
 * The limits on what a brief takes of a document: whole sections only, at most {@link DOCUMENT_BYTES} of one and what is left of {@link ALL_BYTES} of all. PURE.
 */
import type { Bounded, Section } from "./guidance.types.ts";

export const DOCUMENT_BYTES = 6144;
export const ALL_BYTES = 12_288;

const HEADING = /^#{1,6}[ \t]+(.*)$/;
const FENCE = /^[ \t]*(?:```|~~~)/;

/** The sections of a markdown document: the text before its first heading, then each heading with what is under it. A `#` line inside a code fence is no heading. PURE. */
export function sectionsOf(document: string): Section[] {
  const sections: { name: string; lines: string[] }[] = [{ name: "the opening text", lines: [] }];
  let isFenced = false;
  for (const line of document.split(/\r?\n/)) {
    if (FENCE.test(line)) isFenced = !isFenced;
    const heading = isFenced ? null : HEADING.exec(line);
    if (heading !== null) sections.push({ name: heading[1].trim(), lines: [] });
    sections.at(-1)?.lines.push(line);
  }
  return sections.map(({ name, lines }) => ({ name, text: lines.join("\n").trim() })).filter(({ text }) => text !== "");
}

/**
 * The sections that fit, in their order: one too large for what is left is named, and a later one that fits is still taken.
 * @param sections the document's sections
 * @param left the bytes left for this document and those after it
 */
export function bounded(sections: readonly Section[], left: number): Bounded {
  const room = Math.min(DOCUMENT_BYTES, left);
  const taken: string[] = [];
  const omitted: string[] = [];
  let used = 0;
  for (const { name, text } of sections) {
    const bytes = Buffer.byteLength(text);
    if (used + bytes > room) {
      omitted.push(name);
      continue;
    }
    used += bytes;
    taken.push(text);
  }
  return { text: taken.join("\n\n"), omitted, left: left - used };
}
