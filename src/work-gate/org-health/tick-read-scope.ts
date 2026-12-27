/**
 * The repositories the tick reads pull requests and merges from, and the epoch of an ISO date, which the reads of several modules in this folder share.
 */

export const epochOrNull = (iso: unknown): number | null => {
  const at = Date.parse(String(iso));
  return Number.isFinite(at) ? at : null;
};
