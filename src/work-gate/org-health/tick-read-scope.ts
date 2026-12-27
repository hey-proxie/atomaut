/**
 * The epoch of an ISO date, or `null` when it is not one.
 * @param iso the date's text
 */
export const epochOrNull = (iso: unknown): number | null => {
  const at = Date.parse(String(iso));
  return Number.isFinite(at) ? at : null;
};
