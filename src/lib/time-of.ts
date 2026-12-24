// @ts-check
/**
 * A time, as a brief, a card and an item word it: `2026-10-25T12:21:00Z`.
 * @param at the time in milliseconds since the epoch
 */
export const timeOf = (at: number): string => new Date(at).toISOString().replace(/\.\d+Z$/, "Z");
