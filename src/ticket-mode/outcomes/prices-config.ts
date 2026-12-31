// @ts-check
import { TicketSettingsRefusalError } from "../settings/settings-refusal.ts";
import type { PriceRow } from "./index.types.ts";
import { PRICES } from "./prices.ts";

/** The key the prices are read from. */
export const PRICES_KEY = "tickets.prices";

/** What every dollar figure the outcome rollups give says it is priced at. */
export const PRICED_AT = "at configured prices";

const RATE_FIELDS = ["input", "output", "cacheRead"] as const;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether `value` is a whole number of tokens, 1 or more.
 *
 * @param value the value to check
 */
const isWholeTokens = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 1;

/**
 * The trace's published table, as rows of a price table.
 * Prices live in config, not code: a published price changes, and a stale one in code would look measured. This default is the published prices on the day the trace was read, so a machine that names no prices still has figures.
 */
const DEFAULT_PRICES: readonly PriceRow[] = PRICES.map(({ prefix, model, input, output, cacheRead, maxPrompt }) => ({
  ...(prefix !== undefined && { prefix }), ...(model !== undefined && { model }), input, output, cacheRead, ...(maxPrompt !== undefined && { maxPrompt }),
}));

/**
 * The price table `tickets.prices` names, or the trace's published table when it is absent. REFUSES naming the field when it is not a list of rows.
 * A row the file names replaces the table: the file's rows are the whole table, so a model the file leaves out is unpriced, never priced at a neighbour's rate.
 *
 * @param value the value of `tickets.prices` in the host file, or undefined when the file names none
 */
export function pricesOf(value: unknown): readonly PriceRow[] {
  if (value === undefined) return DEFAULT_PRICES;
  if (!Array.isArray(value)) throw new TicketSettingsRefusalError(PRICES_KEY, `must be a list of { prefix or model, input, output, cacheRead, maxPrompt }, not ${JSON.stringify(value)}`);
  return value.map((row, index) => priceRowOf(row, `${PRICES_KEY}[${index}]`));
}

/**
 * One row of `tickets.prices`, checked: one of `prefix` or `model`, and the three rates as dollars per million tokens. REFUSES naming the field.
 *
 * @param value the row as the host file gives it
 * @param at where the row sits in the file, named in a refusal
 */
function priceRowOf(value: unknown, at: string): PriceRow {
  if (!isObject(value)) throw new TicketSettingsRefusalError(at, `must be an object of { prefix or model, input, output, cacheRead }, not ${JSON.stringify(value)}`);
  const { prefix, model } = value;
  refuseUnnamedModel(prefix, model, at);
  refuseBadRate(value, at);
  const maxPrompt = maxPromptOf(value.maxPrompt, at);
  return {
    ...(prefix !== undefined && { prefix: prefix as string }), ...(model !== undefined && { model: model as string }),
    input: value.input as number, output: value.output as number, cacheRead: value.cacheRead as number, ...(maxPrompt !== undefined && { maxPrompt }),
  };
}

/**
 * Refuses a row that names neither or both of `prefix` and `model`, or names one that is not a non-empty string.
 *
 * @param prefix the row's `prefix` field
 * @param model the row's `model` field
 * @param at where the row sits in the file, named in a refusal
 */
function refuseUnnamedModel(prefix: unknown, model: unknown, at: string): void {
  const names = [prefix, model].filter((name) => name !== undefined);
  if (names.length !== 1 || typeof names[0] !== "string" || names[0] === "") {
    throw new TicketSettingsRefusalError(at, "must name exactly one of prefix (the start of a Claude model id) or model (any other model's exact name)");
  }
}

/**
 * Refuses a row whose input, output or cacheRead rate is not a finite number of dollars, 0 or more.
 *
 * @param value the row, an object
 * @param at where the row sits in the file, named in a refusal
 */
function refuseBadRate(value: Record<string, unknown>, at: string): void {
  for (const field of RATE_FIELDS) {
    const rate = value[field];
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0) throw new TicketSettingsRefusalError(`${at}.${field}`, `must be dollars per million tokens, 0 or more, not ${JSON.stringify(rate)}`);
  }
}

/**
 * The row's `maxPrompt`, or undefined when it names none; anything but a whole number of tokens, 1 or more, is refused.
 *
 * @param maxPrompt the row's `maxPrompt` field
 * @param at where the row sits in the file, named in a refusal
 */
function maxPromptOf(maxPrompt: unknown, at: string): number | undefined {
  if (maxPrompt === undefined || isWholeTokens(maxPrompt)) return maxPrompt;
  throw new TicketSettingsRefusalError(`${at}.maxPrompt`, `must be a whole number of tokens, 1 or more, not ${JSON.stringify(maxPrompt)}`);
}
