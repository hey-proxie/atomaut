/**
 * How a paperwork block (HEY-375) lives in a head's repost record, beside the attempts at its verdict: whoever rewrites or drops the attempts keeps the block, and only a block the reviewer wrote itself stops its verdict being posted.
 */
import type { Repost } from "../reviewer-port/reviewer-memory-file.types.ts";
import type { HeldRepost } from "./holds.types.ts";

/** Whether `repost` holds its head back for paperwork. PURE. */
export const isHeld = (repost: Repost | undefined): repost is HeldRepost => repost?.blocked?.misses !== undefined;

/** Whether `repost` carries a block its reviewer wrote (HEY-275). PURE. */
export const isReviewerBlock = (repost: Repost | undefined): boolean => repost?.blocked !== undefined && !isHeld(repost);

/**
 * `next`, with the paperwork block `current` holds: what a head's record becomes when its attempts are rewritten. PURE.
 * @param current the record as it is
 * @param next the attempts to keep
 */
export const keepingHold = (current: Repost | undefined, next: Repost): Repost => (isHeld(current) ? { ...next, blocked: current.blocked } : next);
