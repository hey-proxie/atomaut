/** What the pinned list says, and the fingerprint that tells whether it has changed. */
import { createHash } from "node:crypto";

import type { Ask } from "./ask-fold.types.ts";
import { ELLIPSIS, fit } from "./cut-text.ts";
import type { OverflowOptions, RenderListOptions } from "./list-text.types.ts";

const MAX_LIST_LINE = 120;
const FINGERPRINT_LENGTH = 16;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** `2026-10-10T09:00`: an ISO time cut at the minute. */
const ISO_MINUTE_END = 16;

const NO_OPEN_ASKS = "No open asks.";

/**
 * The pinned list. Its header says WHEN it was written, because its ages are only true then (it is rewritten when the set changes, not on a
 * timer). An empty list says so in one line; one too long for `maxText` says how many more there are.
 * @param options the open asks, the time and the limit
 * @param options.open the open asks, oldest first
 * @param options.nowMs the time the list is written, in epoch milliseconds
 * @param options.maxText the most characters the list may hold
 */
export function renderList({ open, nowMs, maxText }: RenderListOptions): string {
  if (open.length === 0) return NO_OPEN_ASKS;
  const asOf = new Date(nowMs).toISOString().slice(0, ISO_MINUTE_END).replace("T", " ");
  const lines = [`Open asks (${open.length}), as of ${asOf}Z:`];
  const listLines = open.map((ask) => listLine(ask, nowMs));
  for (const [index, line] of listLines.entries()) {
    if (isOverflowing([...lines, line], { after: open.length - index - 1, maxText })) return fit([...lines, andMore(open.length - index)].join("\n"), maxText);
    lines.push(line);
  }
  return fit(lines.join("\n"), maxText);
}

function isOverflowing(lines: string[], { after, maxText }: OverflowOptions): boolean {
  const closing = after > 0 ? [andMore(after)] : [];
  return [...lines, ...closing].join("\n").length > maxText;
}

function andMore(count: number): string {
  return `${ELLIPSIS}and ${count} more`;
}

function listLine(ask: Ask, nowMs: number): string {
  const parsed = ask.row === null ? null : /#(\d+)$/.exec(ask.row);
  const name = parsed === null ? ask.key : `#${parsed[1]}`;
  return `• ${name} ${fit(ask.messages[0]?.firstLine ?? ask.key, MAX_LIST_LINE)} (${describeAge(nowMs - ask.openedAt)})`;
}

export function describeAge(ms: number): string {
  if (ms < HOUR_MS) return `${Math.max(0, Math.floor(ms / MINUTE_MS))}m`;
  if (ms < DAY_MS * 2) return `${Math.floor(ms / HOUR_MS)}h`;
  return `${Math.floor(ms / DAY_MS)}d`;
}

/**
 * What the list is about, and nothing that drifts: the age is NOT in it, which is why a quiet tick edits nothing.
 * @param open the open asks
 */
export function listFingerprint(open: Ask[]): string {
  const body = open.map((ask) => `${ask.askId}\n${ask.messages[0]?.firstLine ?? ""}`).join("\n\n");
  return createHash("sha256").update(body).digest("hex").slice(0, FINGERPRINT_LENGTH);
}
