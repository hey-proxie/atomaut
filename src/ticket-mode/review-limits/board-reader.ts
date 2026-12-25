/**
 * The board's reader of its reviewer's Codex limits (HEY-397), which `GET /api/host` serves.
 */
import { isActive } from "../providers/providers.ts";
import type { BlockReport } from "../providers/setting-reads.types.ts";
import type { ReviewLimits } from "./limit-words.ts";
import { keptForAMinute, readReviewLimits } from "./review-limits.ts";

const readers = new Map<boolean, () => Promise<ReviewLimits>>();

/**
 * The reader of the limits for the board whose `reviewer` block is given, its answer kept a minute; none when the reviewer is not the atomic one, which alone runs on Codex.
 * @param reviewer the host file's `reviewer` block
 */
export function reviewLimitsReaderOf(reviewer: BlockReport): (() => Promise<ReviewLimits>) | undefined {
  if (!isActive(reviewer) || reviewer.provider !== "atomic") return undefined;
  const fallback = String(reviewer.settings.fallbackEngine?.value ?? "").trim() === "claude";
  const reader = readers.get(fallback) ?? keptForAMinute(() => readReviewLimits(process.env, { fallback, now: Date.now() }));
  readers.set(fallback, reader);
  return reader;
}
