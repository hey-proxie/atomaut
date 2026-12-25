// @ts-check
/** How old a head with no check run must be before it is told: a push's checks take a moment to appear (HEY-396). */
export const UNCHECKED_AFTER_MS = 5 * 60_000;

/** `since` when the head has had no check run for over {@link UNCHECKED_AFTER_MS} at `now`, else null. PURE. */
export function oldEnough(since: string | null | undefined, now: number): string | null {
  return typeof since === "string" && now - Date.parse(since) > UNCHECKED_AFTER_MS ? since : null;
}
