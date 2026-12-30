/**
 * The wait an item names that no engineer can finish through: a time later than now, a seat's act, or another row's outcome.
 */
import type { UnfinishableItem } from "../unsplit-done-when.types.ts";
import { firstMatch } from "./done-when-items.ts";

const ISO_INSTANT = /(?<!\w)(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(?::\d{2})?Z?)?(?!\w)/g;
const DEADLINE_BEFORE_DATE = /\b(?:before|by|within|no later than)\s+$/i;
const ROW_REFERENCE = String.raw`(?:(?:the\s+)?(?:row|pr|pull request|issue)\s+)?(?:[\w.-]+/[\w.-]+)?#(\d+)`;
const COUNT = String.raw`(?:a|an|one|two|three|four|five|six|seven|\d+)`;
const UNIT = "(?:minute|hour|day|week|month)s?";

const RELATIVE_TIME: readonly RegExp[] = [
  /\bon day \d+\b/i,
  /\b(?:tomorrow|overnight)\b/i,
  /\bnext (?:week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i,
  new RegExp(String.raw`\b(?:in|after|within)\s+${COUNT}\s+${UNIT}\b`, "i"),
  new RegExp(String.raw`\b${COUNT}\s+${UNIT}\s+(?:later|after|from now)\b`, "i"),
];

const SEAT = String.raw`(?:the\s+)?(?:product-manager|ceo|orchestrator|chairman)`;
const MODAL = String.raw`(?:(?:also|then|must|will|has|have|can|may|should|first|explicitly)\s+)*`;
const ACT = "(?:approves?|approved|signs? off|signed off|rules?|ruled|confirms?|confirmed|accepts?|accepted|replies|replied|answers?|answered|posts?|posted|reads?|read|"
  + "reviews?|reviewed|decides?|decided|lifts?|lifted|releases?|released|reports?|reported|declares?|declared|greenlights?|says?|said|agrees?|agreed|verif(?:y|ies|ied)|"
  + "checks?|checked|disposes?|disposed|runs?|ran|merges?|merged|publishes?|published)";
const SEAT_NOUN = "(?:approval|ruling|sign-off|confirmation|answer|reply|verdict|decision|reading|go-ahead)";

const SEAT_ACT: readonly RegExp[] = [
  new RegExp(String.raw`\b${SEAT}\s+${MODAL}${ACT}\b`, "i"),
  new RegExp(String.raw`\b${ACT}\s+by\s+${SEAT}\b`, "i"),
  new RegExp(String.raw`\b${SEAT}(?:'s|\u2019s)\s+${SEAT_NOUN}\b`, "i"),
  new RegExp(String.raw`\b${SEAT_NOUN}\s+(?:from|of|by)\s+${SEAT}\b`, "i"),
];

const ROW_OUTCOME_VERB = "(?:merges|merged|closes|closed|lands|landed|ships|shipped|finishes|finished|completes|completed|publishes|published|is done|is merged|is closed|is published|"
  + "has merged|has closed|has landed|is finished|is complete)";
const ROW_OUTCOME: readonly RegExp[] = [
  new RegExp(String.raw`\b(?:once|after|when|until|following)\s+${ROW_REFERENCE}\s+${ROW_OUTCOME_VERB}\b`, "i"),
  new RegExp(String.raw`\b(?:waits?|waiting|blocked|depends?|dependent)\s+(?:for|on|by|upon)\s+${ROW_REFERENCE}\b`, "i"),
  new RegExp(String.raw`(?<![\w/])${ROW_REFERENCE}(?:'s|\u2019s)\s+(?:merge|close|landing|outcome|reading|verdict|completion)\b`, "i"),
];

/**
 * The kind of an item the row cannot finish through, or `null`: a time later than `now`, a seat's act, or another row's outcome. Each is a fact a worker would sit holding the claim for.
 * A wait already written as data on the row is not one of these, and a row, seat or date that is only cited is not one either.
 * @param item the Done-when item
 * @param now the filing clock
 */
export function classifyWait(item: string, now: Date): Omit<UnfinishableItem, "text"> | null {
  const instant = laterInstant(item, now);
  if (instant) return { kind: "future-time", evidence: instant, rows: [] };
  const relative = firstMatch(RELATIVE_TIME, item);
  if (relative) return { kind: "future-time", evidence: relative[0], rows: [] };
  const seat = firstMatch(SEAT_ACT, item);
  if (seat) return { kind: "seat-act", evidence: seat[0], rows: [] };
  const row = firstMatch(ROW_OUTCOME, item);
  if (row) return { kind: "row-outcome", evidence: row[0], rows: [Number(row[1])] };
  return null;
}

/**
 * The first instant in an item that is LATER than `now` and is not a deadline (`before`, `by`), as written; `null` when none. A date-only value is midnight UTC.
 * @param item the Done-when item
 * @param now the filing clock
 */
function laterInstant(item: string, now: Date): string | null {
  for (const match of item.matchAll(ISO_INSTANT)) {
    if (DEADLINE_BEFORE_DATE.test(item.slice(0, match.index))) continue;
    if (isAfter(match, now)) return match[0];
  }
  return null;
}

function isAfter(match: RegExpMatchArray, now: Date): boolean {
  const time = (match[2] ?? "T00:00").replace(/Z$/, "");
  const at = Date.parse(`${match[1]}${time.length === "THH:MM".length ? `${time}:00` : time}Z`);
  return Number.isFinite(at) && at > now.getTime();
}
