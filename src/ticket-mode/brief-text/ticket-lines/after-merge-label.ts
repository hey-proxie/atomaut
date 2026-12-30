// @ts-check
/**
 * The grammar of the label that makes a line an After-merge line wherever it stands (HEY-549): `After merge`, `After-merge` or `After the merge`, followed at once by `:`, `.` or `,`.
 * A checkbox may stand before it, and it may be bold only when the bold closes right after it, so the board's own Decisions entry `**After merge: x** is an After-merge check` is no line.
 */

import { present } from "../../../lib/present.ts";
import type { Labelled } from "./after-merge-label.types.ts";

const CHECKBOX = /^\[[ x]\]\s+/i;
const WORDS = String.raw`after(?:[\s-]+|\s+the\s+)merge`;
const LABEL = new RegExp(String.raw`^(?:\*\*${WORDS}(?:(?<boldInside>[:.,])\*\*|\*\*(?<boldAfter>[:.,]))|${WORDS}(?<plain>[:.,]))(?=\s|$)`, "i");
/** The clause after a comma that names who runs the line, or where: it ends at its colon. */
const CLAUSE = /^(?<word>by|on)\s+(?<who>[^:]{1,60}):(?=\s|$)/i;

/** The words of the line `text` with its checkbox and label, `by` or `on` clause included, taken off. PURE. */
export const unlabelled = (text: string): string => labelOf(text)?.rest ?? withoutCheckbox(text);

/**
 * What the label of `text` leaves, or null when `text` does not begin with the label. PURE.
 * @param text a bullet's or a paragraph's words, its marker left out
 */
export function labelOf(text: string): Labelled | null {
  const bare = withoutCheckbox(text);
  const found = LABEL.exec(bare);
  if (found === null) return null;
  const after = bare.slice(found[0].length).trim();
  const clause = [found.groups?.boldInside, found.groups?.boldAfter, found.groups?.plain].includes(",") ? CLAUSE.exec(after) : null;
  if (clause === null) return { rest: after, clause: null };
  const { word, who } = present(clause.groups, "the words of the clause");
  return { rest: after.slice(clause[0].length).trim(), clause: { word: word.toLowerCase() as "by" | "on", who: who.trim() } };
}

/** `text` without the checkbox it may begin with. PURE. */
const withoutCheckbox = (text: string): string => text.replace(CHECKBOX, "");
