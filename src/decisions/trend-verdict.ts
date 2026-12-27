/** The comparison of a number with an earlier reading of it, as one word. */
import type { Verdict, VerdictInput } from "./trend-verdict.types.ts";

/**
 * `unknown` is a number or an earlier reading that could not be read; `no baseline` is a read that found nothing earlier. Neither is `same`, and
 * neither is a delta against 0: a comparison needs two numbers that were READ.
 * @param given the number to compare, with its earlier reading
 * @param given.better which way is better for this number
 * @param given.previous the earlier reading as read (its status, and its numbers by id), or its refusal
 * @param given.id the number's id in the earlier reading
 * @param given.current the current number, or null when it was not read
 */
export function verdictFor({ better, previous, id, current }: VerdictInput): Verdict {
  if (current === null || previous.status === "unreadable") return "unknown";
  const before = previous.numbers?.[id];
  if (before === null || before === undefined || previous.status === "none") return "no baseline";
  if (current === before) return "same";
  return (current < before) === (better === "lower") ? "better" : "worse";
}
