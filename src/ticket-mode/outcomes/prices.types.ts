import type { Tokens } from "./index.types.ts";

/** The rates of a price row: dollars per million tokens, and whether the formula reproduced Claude Code's own `cost_usd`. */
export type Rates = { input: number; output: number; cacheRead: number; verified: boolean };

/** One entry of the price table `PRICES`: its rates, what it matches by, and where and when a vendor's rate was quoted. */
export type PriceEntry = Rates & { prefix?: string; model?: string; source?: string; fetched?: string; maxPrompt?: number; };

/** A turn as `costAt` takes it: its tokens, and the dollars per million its cache reads are priced at in place of the model's own. */
export type CostTurn = { tokens: Tokens; cacheReadRate?: number };
