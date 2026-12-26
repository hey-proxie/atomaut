/** Pricing of the repeat classes: each turn is priced once, by the first class that claims it, and a class whose turns cannot be priced says so rather than reading zero. */
import { costOf } from "../../store.ts";
import type { Tokens, TraceEvent } from "../../store.ts";
import { allTokens, inputSide } from "../tallies.ts";
import { NOT_DERIVABLE } from "../constants.ts";
import type { RepeatClass, Share, Split } from "../index.types.ts";
import type { ClaimAndPriceOptions, ClassHead, Part, Priced } from "./repeat-pricing.types.ts";

/**
 * Every turn unpriced is NOT zero dollars: it is not derivable.
 * @param priced the priced turns of a class
 */
const dollarsOf = (priced: ReturnType<typeof priceOnce>) => (priced.priced === 0 && priced.unpriced > 0 ? NOT_DERIVABLE : priced.dollars);

/**
 * Price `turns` once each (a turn another class took is skipped), whole or by its input side.
 * @param turns the turns to price
 * @param claimed the ids of the turns another class has already priced
 * @param part `whole` for a turn's whole cost, `input` for its input side only
 */
export function priceOnce(turns: TraceEvent[], claimed: Set<string>, part: "whole" | "input") {
  const sum: Priced = { dollars: 0, tokens: 0, floor: false, priced: 0, unpriced: 0 };
  for (const turn of turns) {
    if (claimed.has(turn.id) || !turn.tokens) continue;
    claimAndPrice(turn, { claimed, part, sum });
  }
  return sum;
}

function claimAndPrice(turn: TraceEvent, { claimed, part, sum }: ClaimAndPriceOptions) {
  claimed.add(turn.id);
  const tokens = turn.tokens as Tokens;
  const cost = part === "whole" ? turn.costUsd ?? null : costOf(turn.model, { ...tokens, output: 0 });
  addTokensAndCost(sum, part === "whole" ? allTokens(tokens) : inputSide(tokens), cost);
}

export function addTokensAndCost(accumulator: Priced, tokens: number, cost: number | null) {
  accumulator.tokens += tokens;
  if (typeof cost === "number") {
    accumulator.dollars += cost;
    accumulator.priced += 1;
  } else {
    accumulator.floor = true;
    accumulator.unpriced += 1;
  }
}

/**
 * A class whose every turn is unpriced is NOT zero dollars: it is not derivable, and says how many turns it could not price.
 * @param head the class's id, label and repeat count
 * @param head.id the class's id
 * @param head.label the class's label
 * @param head.count how many repeats the class has
 * @param priced the class's priced turns
 */
export const classOf = (head: ClassHead, priced: ReturnType<typeof priceOnce>): RepeatClass => ({ ...head, dollars: dollarsOf(priced), floor: priced.floor, tokens: priced.tokens, unpriced: priced.unpriced });

export const CHANGES = (["afterChange", "unchanged", "unexplained"] as const);

const figuresOf = ({ count, priced }: Part): Share => ({ count, dollars: dollarsOf(priced), floor: priced.floor, tokens: priced.tokens, unpriced: priced.unpriced });

/**
 * The several parts as one: their repeats and their priced turns, added.
 * @param parts the parts to add up
 */
export const totalOf = (parts: Part[]): Part => ({ count: parts.reduce((sum, part) => sum + part.count, 0), priced: sumPriced(parts.map((part) => part.priced)) });

export const splitOf = (parts: Record<typeof CHANGES[number], Part>): Split => (Object.fromEntries(CHANGES.map((change) => [change, figuresOf(parts[change])])) as Split);

export const sumPriced = (tallies: ReturnType<typeof priceOnce>[]): ReturnType<typeof priceOnce> => {
  const sum: Priced = { dollars: 0, tokens: 0, floor: false, priced: 0, unpriced: 0 };
  for (const one of tallies) Object.assign(sum, addPriced(sum, one));
  return sum;
};
/**
 * The sum of two tallies: their dollars, tokens, priced and unpriced turns, and a floor when either is one.
 * @param sum the tally so far
 * @param one the tally to add
 */
const addPriced = (sum: Priced, one: Priced): Priced => ({ dollars: sum.dollars + one.dollars, tokens: sum.tokens + one.tokens, floor: sum.floor || one.floor, priced: sum.priced + one.priced, unpriced: sum.unpriced + one.unpriced });
