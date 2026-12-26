/**
 * The board's reader of its reviewer's Codex limits (HEY-397), which `GET /api/host` serves.
 */
import { isActive } from "../providers/providers.ts";
import type { BlockReport } from "../providers/setting-reads.types.ts";
import { keptForAMinute, readReviewLimits } from "./review-limits.ts";
import type { ReviewLimitsReader } from "./board-reader.types.ts";

const readers = new Map<boolean, ReviewLimitsReader>();

/**
 * The reader of the limits for the board whose `reviewer` block is given, its answer kept a minute; none when the reviewer is not the atomic one, which alone runs on Codex.
 * @param reviewer the host file's `reviewer` block
 */
export function reviewLimitsReaderOf(reviewer: BlockReport): ReviewLimitsReader | undefined {
  if (!isActive(reviewer) || reviewer.provider !== "atomic") return undefined;
  const isFallback = String(reviewer.settings.fallbackEngine?.value ?? "").trim() === "claude";
  const reader = readers.get(isFallback) ?? keptForAMinute(() => readReviewLimits(process.env, { fallback: isFallback, now: Date.now() }));
  readers.set(isFallback, reader);
  return reader;
}
