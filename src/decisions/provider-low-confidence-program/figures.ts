/** How a question's figures are written. PURE. */

const PERCENT = 100;
const EMPTY = "-";

export const percent = (share: number): string => `${Math.round(share * PERCENT)}%`;
export const number = (value: number | undefined): string => (value === undefined ? EMPTY : value.toFixed(2));
export const day = (at: number): string => new Date(at).toISOString();
