import type { CommentWithBody, NextNotBeforeInput, Reading } from "./reading-schedule.types.ts";

/** A `Reading: <n> at` line in the body, line-anchored so a quoted or inline mention is not read as one. Its timestamp has seconds and the `Z`, as `Not-before:` does. */
const READING_FIELD = /^[ \t]*#{0,6}[ \t]*Reading:[ \t]*(\d+)[ \t]+at[ \t]+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)[ \t]*$/gim;
/** A `Reading <n> posted` line in a comment, line-anchored so a quoted or inline mention is not read as a receipt. */
const READING_POSTED = /^[ \t]*Reading[ \t]+(\d+)[ \t]+posted\b/gim;

/**
 * The instant of the first declared reading with no `Reading <n> posted` on the row, or `null` when the body declares
 * none or every one is posted -- so when the last receipt lands the wait is gone and the row can close.
 *
 * PURE AND CLOCKLESS: it names the next reading whether or not it is already due. Whether that instant is still in
 * the future is `waitingOn`'s question, asked of every date wait the same way.
 *
 * @param given the row, with its body and comments
 * @param given.body the row's body, or `null` when it has none
 * @param given.comments the row's comments, each with its body
 */
export function nextNotBefore({ body, comments }: NextNotBeforeInput): string | null {
  const posted = readingsPosted(comments);
  return readingsDeclared(body).find((r) => !posted.has(r.n))?.at ?? null;
}

/**
 * The reading numbers any comment records as posted.
 *
 * @param comments the row's comments, each with its body
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- a caller passes null for a missing list, which a default parameter does not replace, so the fallback stays
export function readingsPosted(comments: readonly CommentWithBody[] | null | undefined): Set<number> {
  const posted = new Set<number>();
  const listed = comments ?? [];
  for (const comment of listed) {
    const text = String(comment?.body ?? "");
    for (const match of text.matchAll(READING_POSTED)) posted.add(Number(match[1]));
  }
  return posted;
}

/**
 * The body's declared readings in reading order. A repeated number keeps its FIRST line, so a later edit cannot quietly move a reading. A malformed line, or a date the calendar does not have, is ignored, so the reading fails open rather than into a hold nobody can read.
 *
 * @param body the row's body, or `null` when it has none
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- a caller passes null for a missing body, which a default parameter does not replace, so the fallback stays
export function readingsDeclared(body: string | null | undefined): Reading[] {
  const byNumber = new Map<number, Reading>();
  const text = String(body ?? "");
  for (const match of text.matchAll(READING_FIELD)) {
    const readingNumber = Number(match[1]);
    if (!byNumber.has(readingNumber) && isCalendarUtc(match[2])) byNumber.set(readingNumber, { n: readingNumber, at: match[2] });
  }
  return byNumber.values().toArray().toSorted((a, b) => a.n - b.n);
}

/**
 * Whether a digit-shaped UTC timestamp is a date the calendar actually has. `Date.parse` silently rolls
 * `2026-02-31T04:00:00Z` over to 2026-03-03, three days later than typed, so the text is round-tripped and compared back
 * against itself. It lives here, and `waiting-condition.ts` imports it, because the dependency can only point one way.
 *
 * @param iso the timestamp text, shaped `YYYY-MM-DDTHH:MM:SSZ`
 */
export function isCalendarUtc(iso: string): boolean {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 19) === iso.slice(0, 19);
}
