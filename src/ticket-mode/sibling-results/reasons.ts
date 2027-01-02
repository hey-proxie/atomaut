/**
 * What a leftover's reason says (HEY-656): whether it is open, that is, names no measured difference, and which places give the same reason. Fixed phrases and no model, so the same results give the same answer each time. PURE.
 */
import { createHash } from "node:crypto";

import { plain } from "./places.ts";
import type { Found, Leftover, Place, Shared } from "./sibling-results.types.ts";

/** The fewest places that make a proposal. */
export const MIN_PLACES = 3;

/** The words that say a reason is not yet known. */
export const OPEN_PHRASES: readonly RegExp[] = [/^open:/i, /\bnot known\b/i, /\bnot traced\b/i, /\bnot confirmed\b/i, /\bno cause\b/i, /\blead\b/i, /\bsuspected\b/i];

/** The words that give timing as the reason. Timing is the one kind of reason that groups by its words; adding a kind is a reviewed change. */
export const TIMING_PHRASES: readonly RegExp[] = [
  /\btiming\b/i, /\brace\b/i, /\bflaky\b/i, /\bown time\b/i, /\brotates with time\b/i, /\bmoment\b/i, /\beither order\b/i, /\bgrows while\b/i, /\blater\b/i,
  /\bone (?:key|jump) apart\b/i, /\b(?:before|after) the (?:read|focus|page's change)\b/i,
];

/** A number with a unit of time. A size or a count does not explain a reason of timing. */
const MEASURED_TIME = /\b\d+(?:\.\d+)?\s?(?:ms|µs|milliseconds?|seconds?|s|minutes?|min|hours?|h)(?![\p{L}\p{N}])/iu;

const isTiming = (reason: string): boolean => TIMING_PHRASES.some((phrase) => phrase.test(reason));

/** What was found, its `place` and `reason`, as a leftover of `ticket` with its marks. Words that say it is open win over a measured time. */
export function marked({ place, reason }: Found, ticket: string): Leftover {
  const isOfTiming = isTiming(reason);
  const isOpen = OPEN_PHRASES.some((phrase) => phrase.test(reason)) || (isOfTiming && !MEASURED_TIME.test(reason));
  return { ticket, place, reason, open: isOpen, timing: isOfTiming };
}

/** The shared reasons of `places`: timing, and each reason {@link MIN_PLACES} places or more give word for word. */
export function sharedReasons(places: readonly Place[]): Shared[] {
  const timed = places.filter(({ timing }) => timing);
  const untimed = places.filter(({ timing }) => !timing);
  const byWords = Map.groupBy(untimed.flatMap((place) => [...new Set(place.leftovers.map(({ reason }) => plain(reason)))].map((words) => ({ words, place }))), ({ words }) => words);
  const same = byWords.entries().map(([words, each]) => sharedOf(`words-${createHash("sha256").update(words).digest("hex").slice(0, 8)}`, each.map(({ place }) => place))).toArray();
  return [sharedOf("timing", timed), ...same].filter(({ places: shared }) => shared.length >= MIN_PLACES);
}

function sharedOf(kind: string, places: readonly Place[]): Shared {
  return {
    kind,
    places: places.map(({ name, tickets, leftovers, open }) => ({ name, tickets, open, reason: (leftovers.find(({ timing }) => timing) ?? leftovers[0]).reason })),
  };
}
