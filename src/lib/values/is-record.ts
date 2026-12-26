// @ts-check
/** Whether a value read from outside is an object with keys (HEY-143). PURE. */

/** Whether `value` is an object with keys, not an array and not null. PURE. */
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
