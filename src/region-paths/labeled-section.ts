/**
 * The section a body gives any one labelled field (`Region`, `Acceptance`, `Open-check`), and whether it states a value.
 */
import type { LabeledLineAt,LabelPatterns } from "./labeled-section.types.ts";
import { linesUntilNextHeading } from "./region-section.ts";

/**
 * #707: does `body` state a non-empty value for `fieldName` -- naming the field itself is not enough, the
 * "I checked" shape #603's owned-path sign-off already refuses by name. `null`/empty-after-trim text (a
 * heading with nothing under it before the next one) reads as absent, not present-but-blank.
 * @param body @param {string} fieldName
 * @returns
 */
export function hasTemplateField(body: string, fieldName: string): boolean {
  const section = extractLabeledSection(body, fieldName);
  return section !== null && section.trim().length > 0;
}

/**
 * The raw text of a row's own section for ANY of the three required template fields -- Region,
 * Acceptance, or Open-check -- or `null` when the body has none. The same heading/inline shape as
 * `extractRegionSection` (`region-section.ts`) (`## <Field>`, any heading level, optional trailing colon and inline text,
 * OR a bare `Field:` / `**Field:**` line), generalised to a field name so a third and fourth copy of the
 * identical regex pair do not drift from each other or from Region's. `extractRegionSection` itself is
 * left untouched rather than rewritten to call this: its tests pin its exact behaviour, and the risk of a regression there outweighs the small duplication.
 * The value is taken only after a colon, so a heading's descriptive suffix is not mistaken for its value.
 * @param body the row's body
 * @param fieldName the exact label as it appears in a heading or an inline colon line, e.g. "Acceptance" or "Open-check"; matched case-insensitively, word-bounded
 */
export function extractLabeledSection(body: string, fieldName: string): string | null {
  const { heading, inline } = labelPatterns(fieldName);
  const lines = body.split(/\r\n|\r|\n/);
  for (const [index, line] of lines.entries()) {
    const section = labeledSectionOnLine({ lines, index, line, heading, inline });
    if (section !== null) return section;
  }
  return null;
}

function labelPatterns(fieldName: string): LabelPatterns {
  const escaped = RegExp.escape(fieldName);
  const heading = new RegExp(String.raw`^\s*#{1,6}\s*${escaped}\b(?::\s*(.*))?.*$`, "i");
  const inline = new RegExp(String.raw`^\s*(?:\*\*|__)?${escaped}:(?:\*\*|__)?\s*(.*)$`, "i");
  return { heading, inline };
}

function labeledSectionOnLine({ lines, index, line, heading, inline }: LabeledLineAt): string | null {
  const headingMatch = heading.exec(line);
  if (headingMatch) {
    const trailingInline = (headingMatch[1] ?? "").trim();
    return trailingInline.length > 0 ? trailingInline : linesUntilNextHeading(lines, index + 1).join("\n").trim();
  }
  const inlineMatch = inline.exec(line);
  return inlineMatch ? inlineMatch[1].trim() : null;
}
