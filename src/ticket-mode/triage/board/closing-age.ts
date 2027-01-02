// @ts-check
/**
 * How long a verdict may close its note (HEY-675): the code it was proven against moves on, so an older one is judged again first. PURE.
 */
const CLOSE_WITHIN_DAYS = 7;

const CLOSE_WITHIN_MS = CLOSE_WITHIN_DAYS * 24 * 60 * 60 * 1000;

/** Whether a verdict of `at` is too old at `now` to close a note. */
export const isTooOldToClose = (at: number, now: number): boolean => now - at > CLOSE_WITHIN_MS;
