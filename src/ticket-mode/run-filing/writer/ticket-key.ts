// @ts-check
/** What a ticket key looks like, and whether a parsed value is an object to read one from. */

/** A ticket's key, such as `A11-12`. */
export const TICKET_KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
