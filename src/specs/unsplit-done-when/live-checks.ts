/**
 * The Done-when items that name a live check: a reading that exists only after the merge, which a verify row takes.
 */
import { doneWhenItems,QUOTED_SPAN, WITHIN } from "./done-when-items.ts";
import type { LiveCheckItem, LiveCheckOptions } from "./live-checks.types.ts";
import { classifyWait } from "./unfinishable-waits.ts";

const ROW_QUOTED_ON = String.raw`(?:on|in|to)\s+(?:the\s+)?(?:row\s+|issue\s+)?(?:[\w.-]+/[\w.-]+)?#(\d+)`;
/**
 * Each pattern is narrow on purpose: a false positive files a row nobody can finish, and a false negative is caught by the reopen rule, which closes a build that has no live quote.
 * A bare `live` or `quoted` is not enough, and `live reading` alone is not a pattern, because a build row that describes its verify row would file one for the sentence.
 */
const LIVE_CHECK: readonly RegExp[] = [
  new RegExp(String.raw`\bquot(?:e|es|ed|ing)\b${WITHIN}\b${ROW_QUOTED_ON}`, "i"),
  new RegExp(String.raw`\b(?:switch|flag|toggle|setting|gate)\b${WITHIN}\b(?:reads?|reported|shows?|showing|reading)\s+(?:as\s+)?(?:on|live|enabled)\b`, "i"),
  /\b(?:is|are|goes|went|is now|are now)\s+live\b/i,
  /\b(?:after|following|post)[- ](?:the\s+|this\s+)?(?:merge|deploy|deployment|release|rollout)\b/i,
  /\bpublished\s+(?:version|release|package|build)\b/i,
  new RegExp(String.raw`\b(?:version|release|package)\b${WITHIN}\b(?:is|are|was)\s+(?:published|released|live)\b`, "i"),
  /\bin production\b/i,
];

/**
 * The Done-when items that name a LIVE CHECK: a reading that exists only after the merge. An item that is `future-time`, `seat-act` or `row-outcome` is not returned
 * (the first is a reading already, the others are what a verify row cannot take). A live check is not refused, because a verify row takes a reading after the merge.
 * An item that also reads as a post-merge act is still returned here, so a row filed before that refusal existed is verified as it was.
 * @param body the row's body
 * @param options the reading's clock and the build's own number
 * @param options.now the time the reading is taken, to tell a later date from an earlier one
 * @param options.self the number of the build row, whose own quotes are not live readings
 */
export function liveCheckItems(body: string, { now = new Date(), self }: LiveCheckOptions = {}): LiveCheckItem[] {
  const items: LiveCheckItem[] = [];
  for (const text of doneWhenItems(body)) {
    const evidence = classifyWait(text, now) === null ? liveCheckEvidence(text, self) : null;
    if (evidence !== null) items.push({ text, kind: "live-check", evidence, rows: [] });
  }
  return items;
}

/**
 * The phrase in an item that reads as a live check, or `null`. A record quoted on the build's own row is the engineer's completion, not a live reading, so it is skipped.
 * @param item the Done-when item
 * @param self the number of the build row, or undefined
 */
function liveCheckEvidence(item: string, self: number | undefined): string | null {
  const bare = item.replaceAll(QUOTED_SPAN, " ");
  for (const pattern of LIVE_CHECK) {
    const evidence = liveCheckPhrase(pattern, bare, self);
    if (evidence !== null) return evidence;
  }
  return null;
}

function liveCheckPhrase(pattern: RegExp, bare: string, self: number | undefined): string | null {
  const found = pattern.exec(bare);
  if (!found) return null;
  if (self !== undefined && found[1] !== undefined && Number(found[1]) === self) return null;
  return found[0];
}
