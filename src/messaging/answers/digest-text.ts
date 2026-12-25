/**
 * The text of the digest message that carries what the hourly cap held back, cut to the longest text the provider takes. Pure: no state and no clock.
 */

import type { DigestEntry } from "./digest-text.types.ts";

const ELLIPSIS = "…";
const DIGEST_ENTRY_LIMIT = 200;
/**
 * The ONE digest line for everything the hourly cap held back. When the entries do not all fit in `maxText` the last line says how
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
