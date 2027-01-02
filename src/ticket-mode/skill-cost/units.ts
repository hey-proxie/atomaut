/**
 * The unit the measure is in, and how one turn's input units divide between what the conversation carried into a skill, the skill's instructions and the rest. PURE.
 * A unit is an input token: a cache write counts 1.25, a cache read 0.1 and an output token 5.
 */
import type { Tokens } from "../outcomes/index.types.ts";
import { addTokens } from "../outcomes/round-tokens.ts";
import type { ModelSpend, Parts, Spend } from "./skill-cost.types.ts";
import type { SpanState } from "./units.types.ts";

export const WRITE_UNITS = 1.25;
const READ_UNITS = 0.1;
const OUTPUT_UNITS = 5;

export const NO_TOKENS: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 };
const NO_PARTS: Parts = { instructions: 0, carried: 0, code: 0, output: 0, helpers: 0 };

/** The tokens of the prompt a turn was sent: every count of `input`, `cacheRead`, `cacheWrite5m` and `cacheWrite1h`. */
export const contextOf = ({ input, cacheRead, cacheWrite5m, cacheWrite1h }: Tokens): number => input + cacheRead + cacheWrite5m + cacheWrite1h;

const inputUnits = ({ input, cacheRead, cacheWrite5m, cacheWrite1h }: Tokens): number => input + WRITE_UNITS * (cacheWrite5m + cacheWrite1h) + READ_UNITS * cacheRead;

/** All the units of a turn's `tokens`. */
export const unitsOf = (tokens: Tokens): number => inputUnits(tokens) + OUTPUT_UNITS * tokens.output;

/** The units of all parts: `instructions`, `carried`, `code`, `output` and `helpers`. */
export const totalParts = ({ instructions, carried, code, output, helpers }: Parts): number => instructions + carried + code + output + helpers;

/**
 * A turn's units inside a span. The prompt's first `carried` tokens are the conversation as the skill found it, and the cache holds the prompt's start, so they are the cheapest part of it.
 * Of what follows them, the instructions take their share by tokens; skill text an earlier call left in the carried part is instructions too.
 * @param tokens the turn's usage
 * @param span what the span had when the turn was made
 */
export function partsOf(tokens: Tokens, span: SpanState): Parts {
  const context = contextOf(tokens);
  const carriedTokens = Math.min(span.carried, context);
  const unread = context - tokens.cacheRead;
  const freshRate = unread > 0 ? (inputUnits(tokens) - READ_UNITS * tokens.cacheRead) / unread : 0;
  const carried = READ_UNITS * Math.min(tokens.cacheRead, carriedTokens) + freshRate * Math.max(0, carriedTokens - tokens.cacheRead);
  const rest = inputUnits(tokens) - carried;
  const added = context - carriedTokens;
  const instructions = added > 0 ? rest * Math.min(span.instructions, added) / added : 0;
  const held = carriedTokens > 0 ? carried * Math.min(span.held, carriedTokens) / carriedTokens : 0;
  return { ...NO_PARTS, instructions: instructions + held, carried: carried - held, code: rest - instructions, output: OUTPUT_UNITS * tokens.output };
}

/** A turn's `tokens` when it is a helper's: its units are one part. */
export const helperParts = (tokens: Tokens): Parts => ({ ...NO_PARTS, helpers: unitsOf(tokens) });

export const addParts = (a: Parts, b: Parts): Parts => ({
  instructions: a.instructions + b.instructions, carried: a.carried + b.carried, code: a.code + b.code, output: a.output + b.output, helpers: a.helpers + b.helpers,
});

/** The tokens and parts of `a` and `b` added; `a` may be a figure not started yet. */
export const addSpend = (a: Spend | undefined, b: Spend): Spend =>
  ({ tokens: addTokens(a?.tokens ?? NO_TOKENS, b.tokens), parts: addParts(a?.parts ?? NO_PARTS, b.parts) });

/** The units of every model's figure in `spend`. */
export const unitsIn = (spend: ModelSpend): number => Object.values(spend).reduce((sum, { parts }) => sum + totalParts(parts), 0);
