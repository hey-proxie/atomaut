import type { BoardData } from "../board/board-data.types.ts";
import type { RecordedAchievement } from "../board-data/recorded-entries.types.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";

/**
 * The body's word cap: the two-page limit on sections one to five, and the refusal that names what to retire when it is over.
 */

/**
 * The two-page capacity of this file's page style, measured by rendering: at 910 words the appendix begins on page 3.
 * Re-measure it when the page CSS changes, since a cap from another typeface or margin no longer describes two pages.
 */
export const BODY_WORD_CAP = 925;

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/**
 * "2026-09-06", or the honest word for a missing one — never a guess.
 * @param at the timestamp, which may be missing
 */
const dateLabel = (at: string | null) => {
  const parsed = at ? Date.parse(at) : NaN;
  return Number.isNaN(parsed) ? "unknown date" : (at as string).slice(0, 10);
};

const MAX_CLAIM_PREVIEW = 70;
/**
 * A claim, shortened for a refusal message that has to stay scannable, not published.
 * @param text the claim to shorten
 */
const preview = (text: string) =>
  text.length > MAX_CLAIM_PREVIEW ? `${text.slice(0, MAX_CLAIM_PREVIEW - 1)}…` : text;

/**
 * A body over the cap is wrong in the plain markdown preview too, so it is refused before anyone renders a PDF.
 * @param editionFacts the facts the edition is built from
 * @param md the rendered document
 */
export function requireBodyWithinCap(editionFacts: Pick<BoardData, "achievements">, md: string) {
  const refusal = bodyCapRefusal(editionFacts, md);
  if (refusal) throw new CommandStopError(refusal, 5);
}

/**
 * The refusal message, as a pure function of the data and the rendered document, or `null` when the body fits.
 * The refusal lists every achievement OLDEST FIRST, because age is a fact read off the record rather than a guess made under time pressure.
 * @param editionFacts the facts the edition is built from
 * @param md the rendered document
 */
export function bodyCapRefusal(editionFacts: Pick<BoardData, "achievements">, md: string) {
  const words = wordCount(bodyOnly(md));
  if (words <= BODY_WORD_CAP) return null;
  const over = words - BODY_WORD_CAP;
  return [
    `board:document REFUSES — the body is ${words} words against a ${BODY_WORD_CAP} cap.`,
    `Retiring or shortening ${over} word(s) worth of content would fit.`,
    ...achievementRefusalLines(editionFacts.achievements),
  ].join("\n");
}

/**
 * The lines that say what to retire: the achievements oldest first, or where the overflow is when there are none.
 * @param achievements the achievements on the record
 */
function achievementRefusalLines(achievements: RecordedAchievement[]) {
  if (achievements.length === 0) {
    return ["No achievements are recorded to retire, so the overflow is in the other sections' prose "
      + "— cut repetition or move detail to the appendix."];
  }
  return ["The achievements, oldest first:", ...oldestFirstLines(achievements),
    "Retire one, or shorten the entry you are adding."];
}

/**
 * One line per achievement, oldest first, with its position so a reader can name it.
 * @param achievements the achievements on the record
 */
function oldestFirstLines(achievements: RecordedAchievement[]) {
  const oldestFirst = achievements.toSorted((a, b) => Date.parse(a.at ?? "0") - Date.parse(b.at ?? "0"));
  return oldestFirst.map((achievement, position) => {
    const text = achievement.boardClaim ?? achievement.claim;
    return `  [${position}] "${preview(text ?? "")}"   written ${dateLabel(achievement.at)}, ${wordCount(text ?? "")} words`;
  });
}

/**
 * Sections one to five only: not the title, not the summary, not the appendix.
 * It is exported so the test and the cap check share one copy of the slice.
 * @param md the rendered document
 */
export function bodyOnly(md: string) {
  const start = md.indexOf("\n## ", md.indexOf("## Executive summary") + 1);
  const from = start === -1 ? md.indexOf("\n## ") : start;
  const to = md.indexOf("## Appendix");
  return md.slice(from === -1 ? 0 : from, to === -1 ? undefined : to);
}
