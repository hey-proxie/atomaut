/** Test support: what `wake-stranded-order.test.ts` and its end-to-end file both use. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handoffId } from "../../ticket-mode/seat-prompt/handoff-queue.ts";
import type { OrderOptions, ScratchBody } from "./wake-stranded-order.types.ts";

export const HOUR = 3_600_000;
export const NOW = Date.parse("2026-09-25T07:30:00Z");
export const AT_TEARDOWN = Date.parse("2026-09-25T05:00:00Z");

/**
 * Queue file with these entries, one JSON line each, as `prompt-session` leaves them.
 * @param directory the scratch directory the queue file is written in
 * @param entries the orders to write, one per line
 */
export function queueWith(directory: string, entries: object[]) {
  const path = join(directory, "prompt-session-handoffs");
  writeFileSync(path, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
  return path;
}

export function scratch<T>(body: ScratchBody<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "stranded-order-"));
  try {
    return body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * The shape of the real entry: `prompt-session`'s attribution line, then the order.
 * @param options what the order is made of
 * @param options.session the session the order is queued to
 * @param options.text the order's own text
 * @param options.ageHours how many hours before NOW the order was queued
 * @param options.extra fields merged over the entry, such as `decision` or `queuedAt`
 */
export function order({ session, text, ageHours = 7.1, extra = {} }: OrderOptions) {
  const prompt = `Sent to you by \`product-manager\` (reply by messaging that session, or on the row), through \`prompt:session\`:\n\n${text}`;
  return { id: handoffId(session, prompt), session, prompt, queuedAt: NOW - ageHours * HOUR, decision: false, ...extra };
}
