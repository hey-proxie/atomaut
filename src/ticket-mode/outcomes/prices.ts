// @ts-check
/**
 * It imports only the token type, so the outcome records can price their tokens without the store's row-mode imports.
 */
import type { Tokens } from "./tokens.ts";

const TOKENS_PER_MILLION = 1_000_000;
/** Claude Code reports cost_usd to 7 places; rounding only removes float noise. */
export const COST_PRECISION = 100_000_000;
const WRITE_5M_FACTOR = 1.25;
const WRITE_1H_FACTOR = 2;

type Rates = { input: number; output: number; cacheRead: number; verified: boolean };

/** One row of a price table: dollars per million tokens for the models it matches, by `prefix` (a Claude id) or by exact `model` (any other vendor's). */
export type PriceRow = Readonly<{ prefix?: string; model?: string; input: number; output: number; cacheRead: number; maxPrompt?: number }>;

/**
 * Dollars per million tokens, `cacheRead` as the pricing page lists it (read 2026-10-08, #4057): the factor on input is not the same for every model (Fable 5.1 $0.25 on a $10 input,
 * Fable 5 $1, Sonnet 5.5 $0.10). `verified` is true where the formula reproduced Claude Code's own `cost_usd` (2026-10-04, #3494); the others are the published rates.
 * A row is NOT verified when it disagrees with the page: `cost_usd` is the client's estimate and the page is the billing rate (Sonnet 5.5, which `cost_usd` priced at the old $0.20).
 * A Claude row matches by `prefix` (ids carry dated suffixes). A row of any OTHER vendor matches by `model`, the EXACT name, and carries `source` (the URL it was quoted from) and `fetched`
 * (the date), because a rate borrowed from a neighbouring model is an invention with a citation on it (#4076, #4055 move 10): `gpt-5.6-luna-pro` is a different model with a different price.
 * `maxPrompt` is the largest prompt (input + cached + cache writes) the listed rates are quoted for: a request above it costs `null`, because the page states a different rate there and not all of it.
 * A row stands before any row whose prefix it extends, since `costOf` takes the first prefix that matches. Without that, the older `claude-opus-5` and `claude-sonnet-5` rows would price the `-5-5` turns.
 */
export const PRICES: (Rates & { prefix?: string; model?: string; source?: string; fetched?: string; maxPrompt?: number; })[] = [
  { prefix: "claude-fable-5-1", input: 10, output: 50, cacheRead: 0.25, verified: false },
  { prefix: "claude-fable-5", input: 10, output: 50, cacheRead: 1, verified: false },
  { prefix: "claude-opus-5-5", input: 4, output: 20, cacheRead: 0.2, verified: false },
  { prefix: "claude-sonnet-5-5", input: 2, output: 10, cacheRead: 0.1, verified: false },
  { prefix: "claude-opus-5", input: 5, output: 25, cacheRead: 0.5, verified: false },
  { prefix: "claude-sonnet-5", input: 2, output: 10, cacheRead: 0.2, verified: false },
  { prefix: "claude-haiku-5-5", input: 0.1, output: 0.5, cacheRead: 0.01, verified: false, maxPrompt: 100_000 },
  { prefix: "claude-haiku-4-5", input: 1, output: 5, cacheRead: 0.1, verified: true },
  { model: "gpt-5.6-luna", input: 0.2, output: 1.2, cacheRead: 0.02, verified: false, source: "https://developers.openai.com/api/docs/models/gpt-5.6-luna.md", fetched: "2026-10-08", maxPrompt: 272_000 },
];

/**
 * Cost of a turn at the prices in {@link PRICES}, or `null` when the model has no price: an unpriced turn is unknown, and 0 would say it was free.
 * @param model the turn's model, when it names one
 * @param tokens the turn's tokens
 * @param cacheReadRate dollars per million for the cache-read tokens in place of the model's own: how `trace cost` reads a turn the way Claude Code's own display does
 */
export function costOf(model: string | undefined, tokens: Tokens, cacheReadRate?: number): number | null {
  return costAt(PRICES, model, { tokens, cacheReadRate });
}

/**
 * Cost of a turn at `prices`, or `null` when the model has no row there: an unpriced turn is unknown, and 0 would say it was free. A Claude row matches by `prefix`, the first that does;
 * any other row by its exact `model`.
 * @param prices the price rows the turn is matched against
 * @param model the turn's model, when it names one
 * @param turn the turn's tokens, and how its cache reads are priced
 * @param turn.tokens the turn's tokens
 * @param turn.cacheReadRate dollars per million for the cache-read tokens in place of the model's own: how `trace cost` reads a turn the way Claude Code's own display does
 */
export function costAt(prices: readonly PriceRow[], model: string | undefined, turn: { tokens: Tokens; cacheReadRate?: number }): number | null {
  const { tokens, cacheReadRate } = turn;
  const price = prices.find((entry) => (entry.model === undefined ? model?.startsWith(entry.prefix ?? "") : model === entry.model));
  if (!price) return null;
  if (price.maxPrompt !== undefined && tokens.input + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h > price.maxPrompt) return null;
  const dollars = (tokens.input * price.input + tokens.output * price.output + tokens.cacheRead * (cacheReadRate ?? price.cacheRead)
    + tokens.cacheWrite5m * price.input * WRITE_5M_FACTOR + tokens.cacheWrite1h * price.input * WRITE_1H_FACTOR) / TOKENS_PER_MILLION;
  return Math.round(dollars * COST_PRECISION) / COST_PRECISION;
}
