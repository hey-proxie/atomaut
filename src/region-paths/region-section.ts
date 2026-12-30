/**
 * Where a body's `## Region` section starts and ends, what of it is left out as an exclusion, and whether it says the row has no files.
 */
import { FENCE_LINE } from "./region-declaration-shapes.ts";
import type { ExclusionState, ExclusionStep, LineAt } from "./region-section.types.ts";

const REGION_HEADING = /^\s*#{1,6}\s*Region\s*:?\s*(.*)$/i;
const REGION_INLINE = /^\s*(?:\*\*|__)?Region:(?:\*\*|__)?\s*(.*)$/i;
const MARKDOWN_HEADING = /^\s*#{1,6}\s+\S/;

/**
 * A bold paragraph that says a path is NOT this row's must not declare it: the Region runs to the next heading, so the paragraph sits inside it, and its path would reach the lane label and the file-overlap rule.
 * The labels are a list somebody chose, never inferred, so trimming on them is safe; the unused spellings stay because the next author will not have read this list.
 */
const EXCLUSION_LABEL = /^\s*(?:\*\*|__)[^\n]*?(?<![A-Za-z0-9])(?:deliberately (?:not|out)\b|not in the region\b|not in scope\b|out of the region\b)/i;

/**
 * #2177: THE ONE SPELLING OF "THIS ROW HAS NO FILES, ON PURPOSE", read by the filer AND the claimer.
 *
 * #989's own words, so the clock, the filer and `row-reachability` name one category rather than three
 * spellings. It lived as a private `const` in `row-file.ts`, so the filer demanded the sentence and the
 * claimer never heard of it and told a correctly declared row to add paths it does not have. It sits
 * beside `extractRegionSection` because that is what scopes it: a regex of its own over the whole body
 * disagreed with the shared extractor both ways (the inline `Region:` form, and a `###` sub-heading that
 * ends the section everywhere else).
 */
export const NOT_A_COMMIT = /its deliverable is not a commit/i;

/**
 * Did this row's `## Region` section say its deliverable is not a commit? Scoped to the section, never
 * the body: the phrase appears in prose on rows that DO change files, and a declaration that can be made
 * by accident elsewhere is the easy path past the check that demands it.
 * @param body the row's body
 */
export function declaresNoCommit(body: string): boolean {
  const section = extractRegionSection(body);
  return section !== null && NOT_A_COMMIT.test(section);
}

/**
 * The raw text of a row's own declared `## Region` (or inline `Region:`) section, or `null` when
 * the body has no Region section at all. Deliberately returns text, not paths -- `declaredRegionFiles`
 * (`../specs/region-paths.ts`) runs `regionPathsFromBody` over exactly this substring, so a Region section and a whole body
 * are read by the identical path grammar and can never disagree about what counts as a path.
 * @param body the row's body
 */
export function extractRegionSection(body: string): string | null {
  const lines = body.split(/\r\n|\r|\n/);
  for (const [index, line] of lines.entries()) {
    const section = regionSectionOnLine({ lines, index, line });
    if (section !== null) return section;
  }
  return null;
}

function regionSectionOnLine({ lines, index, line }: LineAt): string | null {
  const heading = REGION_HEADING.exec(line);
  if (heading) {
    const inline = heading[1].trim();
    return inline.length > 0 ? inline : withoutExclusionParagraphs(linesUntilNextHeading(lines, index + 1)).join("\n");
  }
  const plain = REGION_INLINE.exec(line);
  return plain ? plain[1].trim() : null;
}

/**
 * Every line after `startIndex`, up to (not including) the next markdown heading or the end.
 * @param lines the row's body, split into lines
 * @param startIndex the first line to keep
 */
export function linesUntilNextHeading(lines: string[], startIndex: number): string[] {
  const rest = [];
  for (const later of lines.slice(startIndex)) {
    if (MARKDOWN_HEADING.test(later)) break;
    rest.push(later);
  }
  return rest;
}

/**
 * `lines` minus every exclusion paragraph -- label line and continuations, up to the first blank line or
 * fence -- outside a code fence. A blank line ends it: a Region's paragraphs are blank-line separated, and
 * a path on the far side of one is the row's own. Lines inside a fence are never trimmed, so a fenced path
 * beneath an exclusion label still declares.
 * @param lines @returns {string[]}
 */
function withoutExclusionParagraphs(lines: string[]): string[] {
  let state: ExclusionState = { inFence: false, inExclusion: false };
  return lines.filter((line) => {
    const step = nextExclusionState(state, line);
    state = step.state;
    return step.keep;
  });
}

function nextExclusionState(previous: ExclusionState, line: string): ExclusionStep {
  if (FENCE_LINE.test(line)) return { state: { inFence: !previous.inFence, inExclusion: false }, keep: true };
  if (previous.inFence) return { state: previous, keep: true };
  if (line.trim() === "") return { state: { inFence: false, inExclusion: false }, keep: true };
  const inExclusion = previous.inExclusion || EXCLUSION_LABEL.test(line);
  return { state: { inFence: false, inExclusion }, keep: !inExclusion };
}
