// @ts-check
/**
 * The ticket's description rewritten with the planner's moves: the lines taken from Before merge, put under After merge, and recorded in a Decisions entry.
 */

import { lastHeading } from "../../decisions/answer-decision.ts";
import { linesOf, sectionEnd } from "../../decisions/ticket-decisions.ts";
import type { Line } from "../../decisions/ticket-decisions.types.ts";
import type { Move, Part } from "../after-merge-move.types.ts";
import { AFTER_MERGE, beforeMergeOf, BULLET, bulletsOf, PART_HEADING, partOf,SECTION_LEVEL } from "./done-when.ts";
import { decisionLine, movedLine } from "./moved-line.ts";
import type { Moving, PartPair } from "./ticket-rewrite.types.ts";

/**
 * The ticket's `description` with each of `moves` still under `### Before merge` (or in a Done-when with no parts, which is then written with a `### Before merge` part holding the lines that stay) moved under
 * `### After merge` (made after the Before-merge part when the ticket has none), and one entry
 * `## Decisions (the planner, <date>)` recording them. A move whose line is no longer under Before merge is left out, so the text a rewrite gives is rewritten to itself. Every word it writes is the ticket's own line, the reason's fixed words or the checked `who`, so no planner prose reaches the ticket. A Done-when with no parts has its After-merge part made past a collapsible block, since placed above one the part would read the block's lines as After-merge checks. `date` is `YYYY-MM-DD`. PURE.
 */
export function withMoves(description: string, moves: readonly Move[], date: string): string {
  const lines = linesOf(description);
  const before = beforeMergeOf(lines);
  const moving = movingBullets(lines, before, moves);
  if (before === null || moving.length === 0) return description;
  const taken = new Set(moving.flatMap(({ start, end }) => Array.from({ length: end - start }, (_, at) => start + at)));
  const kept = before.partless === true ? inParts(lines, before, taken) : lines.map(({ text }, at) => (taken.has(at) ? null : text));
  const into = before.partless === true ? { ...before, end: sectionEnd(lines, before.heading, SECTION_LEVEL) } : before;
  const rewritten = withAfterMerge(kept, { before: into, after: partOf(lines, AFTER_MERGE) }, moving.flatMap((bullet) => movedBullet(lines, bullet)));
  return withEntry(rewritten, `## Decisions (the planner, ${date})`, [...new Set(moving.map(({ move }) => decisionLine(move)))]);
}

/**
 * The text with `added` appended as the description's last section headed `heading`, or under that heading when it is the last one already. PURE.
 *
 * @param text the description so far
 * @param heading the heading of the entry
 * @param added the lines to add under the heading
 */
function withEntry(text: string, heading: string, added: readonly string[]): string {
  const body = text.trimEnd();
  return `${body}\n\n${lastHeading(body) === heading ? "" : `${heading}\n\n`}${added.join("\n")}\n`;
}

/**
 * The lines of a description whose Done-when has no parts (`before`), null for a line moved out (`taken`), written in parts: a `### Before merge` heading below the Done-when's own; each other `###` heading of the
 * section one level down, so what it heads stays Before merge; and no blank line outside a fence in its lines that follows another, so a Done-when left with no line has its parts one blank line apart. PURE.
 *
 * @param lines the description's lines
 * @param before the Done-when with no parts
 * @param taken the indexes of the lines moved out
 */
function inParts(lines: readonly Line[], before: Part, taken: ReadonlySet<number>): (string | null)[] {
  const section = sectionEnd(lines, before.heading, SECTION_LEVEL);
  let lastKept: string | null = null;
  return lines.map(({ text, fenced }, at) => {
    const isDoubled = !fenced && at > before.heading && at < before.end && text.trim() === "" && lastKept?.trim() === "";
    if (isDoubled || taken.has(at)) return null;
    const isSubheading = !fenced && at > before.heading && at < section && PART_HEADING.test(text);
    lastKept = at === before.heading ? `${text}\n\n### Before merge` : (isSubheading ? `#${text}` : text);
    return lastKept;
  });
}

/**
 * The bullets of the Before-merge part that one of `moves` names, each with its move. PURE.
 *
 * @param lines the ticket's lines
 * @param before the Before-merge part, or null for none
 * @param moves the moves to apply
 */
const movingBullets = (lines: readonly Line[], before: Part | null, moves: readonly Move[]): Moving[] =>
  bulletsOf(lines, before).flatMap((bullet) => {
    const move = moves.find(({ line }) => line === bullet.text);
    return move === undefined ? [] : { ...bullet, move };
  });

/**
 * A moved bullet's lines as the After-merge part holds them: its own bullet marker and the moved line, then the indented lines that went on with it. PURE.
 *
 * @param lines the ticket's lines
 * @param moving the bullet being moved
 * @param moving.start the index of the bullet's first line
 * @param moving.end the index past the bullet's last line
 * @param moving.move the move the bullet is written from
 */
function movedBullet(lines: readonly Line[], { start, end, move }: Moving): string[] {
  const marker = BULLET.exec(lines[start].text)?.[1].trimStart() ?? "* ";
  return [`${marker}${movedLine(move)}`, ...lines.slice(start + 1, end).map(({ text }) => text)];
}

/**
 * The kept lines (null for a line moved out) with `added` at the end of the After-merge part, past its own trailing blank lines, or in a new `### After merge` part after the Before-merge one when the ticket
 * has none, joined into the description. PURE.
 *
 * @param kept the kept lines, null for a line moved out
 * @param parts where the Before-merge and After-merge parts are
 * @param parts.before the Before-merge part
 * @param parts.after the After-merge part, or null when the ticket has none
 * @param added the moved bullets to add
 */
function withAfterMerge(kept: readonly (string | null)[], { before, after }: PartPair, added: readonly string[]): string {
  const into = after === null ? before.end : lastFilled(kept, after.heading, after.end) + 1;
  const apart = kept.slice(0, into).findLast((text) => text !== null)?.trim() === "" ? [] : [""];
  const insert = after === null ? [...apart, "### After merge", "", ...added, ""] : [...(into === after.heading + 1 ? [""] : []), ...added];
  return [...kept.slice(0, into), ...insert, ...kept.slice(into)].filter((text): text is string => text !== null).join("\n");
}

/**
 * The index of the last line from `from` up to `to` that is kept and not blank. PURE.
 *
 * @param kept the kept lines, null for a line moved out
 * @param from the heading line of the part
 * @param to the index past the part's last line
 */
function lastFilled(kept: readonly (string | null)[], from: number, to: number): number {
  for (let at = to - 1; at > from; at--) {
    const text = kept[at];
    if (text !== null && text.trim() !== "") return at;
  }
  return from;
}
