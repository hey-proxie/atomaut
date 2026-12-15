/** The price table and its formulas moved to `src/ticket-mode/outcomes/prices.ts` (ADR 0019 step 3), a leaf that ticket mode reads without row mode. This re-exports every export of it, so the trace's readers keep their imports. */
export { COST_PRECISION, costAt, costOf, PRICES, type PriceRow } from "../ticket-mode/outcomes/prices.ts";
