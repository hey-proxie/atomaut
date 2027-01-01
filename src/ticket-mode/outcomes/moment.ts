/** A time as the outcomes' query writes it, an ISO date or time or a number of ms, read from its `text` into ms; NaN for anything else. PURE, with no imports, so the board's page reads it too. */
export const momentOf = (text: string): number => (/^\d+$/.test(text) ? Number(text) : Date.parse(text));
