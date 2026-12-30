import type { Taken } from "./parts.types.ts";

export const TELEGRAM_MAX_MESSAGE = 4096;

/** How many Telegram messages one `send` may become. A body longer than this is the core's to shorten, and is refused here. */
export const MAX_PARTS = 5;

const NEWLINE = "\n";

/** The last code point that one code unit holds. A character above it is a surrogate pair. */
const LAST_SINGLE_UNIT = 0xff_ff;

/**
 * Returns the parts, or a refusal: a provider rejects what it cannot deliver whole rather than cutting it silently. `maxText` is MAX_PARTS whole messages, so the core's shortening still bounds a runaway body while this module cuts what it is given into messages Telegram will take.
 * @param text the message's text
 */
export function partsOf(text: unknown): string[] {
  if (typeof text !== "string" || text === "") throw new RangeError("telegram: text is empty");
  const limit = TELEGRAM_MAX_MESSAGE * MAX_PARTS;
  if (text.length > limit) throw new RangeError(`telegram: ${text.length} characters exceeds maxText ${limit}`);
  const parts = splitText(text);
  if (parts.length > MAX_PARTS) throw new RangeError(`telegram: the text needs ${parts.length} messages, over the ${MAX_PARTS} one send may become`);
  return parts;
}

/**
 * `text` as parts of at most `limit` characters, each ending at a line boundary where the text has one. The newline a part ends at is
 * the separator and is not repeated at the head of the next part; a line longer than `limit` is cut at the limit.
 * @param text the text to cut
 * @param limit the most characters a part may have
 */
export function splitText(text: string, limit: number = TELEGRAM_MAX_MESSAGE): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest !== "") rest = takeInto(parts, rest, limit);
  return parts;
}

/**
 * Adds the first part of `text`, of at most `limit` characters, to `parts`, and returns what is left to send.
 * @param parts the parts so far
 * @param text the text still to cut
 * @param limit the most characters a part may have
 */
function takeInto(parts: string[], text: string, limit: number): string {
  const { part, rest } = takeOne(text, limit);
  parts.push(part);
  return rest;
}

/**
 * Returns the first part, and what is left to send. A newline at index 0 would make an empty part, and a line longer than the limit has none to cut at, so it is cut where it stands.
 * @param text the text to cut
 * @param limit the most characters a part may have
 */
function takeOne(text: string, limit: number): Taken {
  if (text.length <= limit) return { part: text, rest: "" };
  const lineEnd = text.lastIndexOf(NEWLINE, limit);
  if (lineEnd > 0) return { part: text.slice(0, lineEnd), rest: text.slice(lineEnd + NEWLINE.length) };
  const end = whole(text, limit);
  return { part: text.slice(0, end), rest: text.slice(end) };
}

/**
 * Returns: `end`, moved back by one when it would cut a surrogate pair in half
 * @param text the text being cut
 * @param end the index the cut would be made at
 */
function whole(text: string, end: number): number {
  const isPairStart = (text.codePointAt(end - 1) ?? 0) > LAST_SINGLE_UNIT;
  return isPairStart && end > 1 ? end - 1 : end;
}
