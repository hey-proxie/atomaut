/** The key the turns of a store are summed under. */
export type CostBy = "day" | "row" | "cause" | "session";

/** The turns summed under one key: their number, how many were unpriced, and their dollars at both rates. */
export type CostRow = { key: string; turns: number; unpriced: number; usd: number; usdAtClientRate: number };

/** The rows by key and the total of a cost report. */
export type CostReport = { rows: CostRow[]; total: CostRow };

/** A turn with its dollars at both rates, each `null` when it has no price. */
export type PricedTurn = { usd: number | null; atClient: number | null };
