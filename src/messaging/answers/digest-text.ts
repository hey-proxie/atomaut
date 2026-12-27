/**
 * The text of the digest messages that carry what the hourly cap held back, cut to the longest text the provider takes. Pure: no state and no clock.
 */

import type { AnnouncementDigest, DigestEntry } from "./digest-text.types.ts";

const ELLIPSIS = "…";
const DIGEST_ENTRY_LIMIT = 200;
/**
 * The ONE digest line for the asks the hourly cap held back. When the entries do not all fit in `maxText` the last line says how
 * many more there are; every one of them is still covered by this digest, so none is lost.
 * @param entries the held-back notifications, in order
 * @param maxText the longest text the provider takes
 */
export function composeDigest(entries: DigestEntry[], maxText: number) {
  const head = `${entries.length} notification${entries.length === 1 ? "" : "s"} held back by the hourly cap:`;
  const lines = [head];
  for (const [index, entry] of entries.entries()) {
    lines.push(digestEntryLine(entry));
    if (isOverflowing(lines, entries.length - index - 1, maxText)) return fit([...lines.slice(0, -1), overflowLine(entries.length - index)].join("\n"), maxText);
  }
  return fit(lines.join("\n"), maxText);
}

/**
 * The message that carries held-back announcements whole, since they are read nowhere else: as many of them, in order, as fit in `maxText`, and the entries it holds. One alone is its
 * own text, as if it had gone at once, and is cut only when it alone is too long.
 * @param entries the held-back announcements, in order, at least one
 * @param maxText the longest text the provider takes
 */
export function composeAnnouncementDigest<Entry extends DigestEntry>(entries: Entry[], maxText: number): AnnouncementDigest<Entry> {
  const count = mostThatFit(entries, maxText);
  const covered = entries.slice(0, count);
  return { text: count > 1 ? numberedTexts(covered) : fit(entries[0].text, maxText), covered };
}

/** How many of `entries`, from the first, fit whole in one message of `maxText`; one when not even two do. */
function mostThatFit(entries: DigestEntry[], maxText: number): number {
  let count = entries.length;
  while (count > 1 && numberedTexts(entries.slice(0, count)).length > maxText) count -= 1;
  return count;
}

function numberedTexts(entries: DigestEntry[]): string {
  const texts = entries.map(({ text }, index) => `(${index + 1} of ${entries.length})\n${text}`);
  return `${entries.length} announcements held back by the hourly cap:\n${texts.join("\n\n")}`;
}

function digestEntryLine({ kind, text }: DigestEntry): string {
  return `- ${kind === "cleared" ? "cleared: " : ""}${fit(text.split("\n", 1)[0], DIGEST_ENTRY_LIMIT)}`;
}

/** Whether `lines`, followed by the line saying that `after` more are left, is longer than `maxText` */
function isOverflowing(lines: string[], after: number, maxText: number): boolean {
  const trailer = after > 0 ? [overflowLine(after)] : [];
  return [...lines, ...trailer].join("\n").length > maxText;
}

function overflowLine(count: number): string {
  return `${ELLIPSIS}and ${count} more (see the delivery log)`;
}

export function fit(body: string, maxText: number): string {
  return body.length <= maxText ? body : `${body.slice(0, Math.max(0, maxText - 1))}${ELLIPSIS}`;
}
