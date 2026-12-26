// @ts-check
/**
 * It imports only a type, so the outcome records of ticket mode can import it.
 * `src/trace/pricing/tokens.ts` re-exports it and `store.ts` re-exports both names, so a move must update them.
 */

import type { Tokens } from "./index.types.ts";

export function tokensOf(usage: any): Tokens {
  const split = usage?.cache_creation;
  const written = usage?.cache_creation_input_tokens ?? 0;
  return {
    input: usage?.input_tokens ?? 0,
    output: usage?.output_tokens ?? 0,
    cacheRead: usage?.cache_read_input_tokens ?? 0,
    cacheWrite5m: split ? (split.ephemeral_5m_input_tokens ?? 0) : 0,
    cacheWrite1h: split ? (split.ephemeral_1h_input_tokens ?? 0) : written,
  };
}
