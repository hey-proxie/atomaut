// @ts-check
/** `check_in`'s lines of the pull requests the board holds (HEY-679): those held over 30 minutes for the top of the answer, the others for their own list. PURE. */
import type { HeldPullsRead } from "../../ticket-mode/pull-routes/held-route.types.ts";
import { oneLine } from "../cap.ts";
import type { Part } from "./check-in-reads.types.ts";
import type { HeldPullRow } from "./held-pulls.types.ts";

const MINUTE_MS = 60_000;
/** A pull request held for longer than this is named at the top of the answer. */
const TOP_AFTER_MS = 30 * MINUTE_MS;
/** What a hold waits for ends with its reason, which a short cut would drop. */
const WAITS_CHARS = 400;

/**
 * Each held pull request of `read`, the longest held first, or null when the board's list was not read.
 * @param read what `GET /api/pulls/held` answered, or null
 * @param now the time (ms) the ages are told at
 */
export function heldPullsOf(read: HeldPullsRead | null, now: number): HeldPullRow[] | null {
  if (read === null) return null;
  return read.pulls.map(({ url, key, since, waits }) => ({ url, key, heldMs: Math.max(0, now - since), waits })).toSorted((one, other) => other.heldMs - one.heldMs);
}

/** The pull requests of `rows` held for over 30 minutes, each on a line, none cut off the list; nothing when there are none or the list was not read. PURE. */
export const longHeldPart = (rows: readonly HeldPullRow[] | null): string[] => headed("Held by the board for over 30 min", (rows ?? []).filter(isLong));

/**
 * The pull requests held for 30 minutes or less, or that the list was not read, so that an unread list is never taken for an empty one.
 * @param rows the held pull requests, or null
 * @param part the read they came from
 */
export function heldPart(rows: readonly HeldPullRow[] | null, part: Part<unknown>): string[] {
  if (rows === null) return [`Held pull requests: not read (${oneLine(part.failure ?? "not served", 160)})`];
  return headed("Held by the board", rows.filter((row) => !isLong(row)));
}

const isLong = ({ heldMs }: HeldPullRow): boolean => heldMs > TOP_AFTER_MS;

const headed = (head: string, rows: readonly HeldPullRow[]): string[] => (rows.length === 0 ? [] : [`${head} (${rows.length}):`, ...rows.map(heldLine)]);

const heldLine = ({ url, key, heldMs, waits }: HeldPullRow): string => `- ${shortLabel(url)} (${key}), ${Math.floor(heldMs / MINUTE_MS)} min: ${oneLine(waits, WAITS_CHARS)}`;

/** `url` as `repository#number`. PURE. */
const shortLabel = (url: string): string => url.replace(/^.*\/([^/]+)\/pull\/(\d+)$/, "$1#$2");
