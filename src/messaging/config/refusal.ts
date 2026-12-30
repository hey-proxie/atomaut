/**
 * How a messaging configuration that is present and wrong is refused, by the file and the dotted key at fault.
 */

import type { Place, RefusalOptions, UnknownKeysCheck } from "../config.types.ts";

/** The file a project declares itself in, which a refusal names unless told another. */
export const PROJECT_FILE = ".agent-org/project.json";

/** A configuration that is present and wrong. `field` is a dotted path (`messaging.summary.at`, or `tickets.messaging.summary.at` on a ticket-only host) and `source` names the file read. */
export class MessagingConfigRefusal extends Error {
  field: string;

  constructor(field: string, reason: string, { source = PROJECT_FILE, options = {} }: RefusalOptions = {}) {
    super(`${source}: ${field}: ${reason}`, options);
    this.name = "MessagingConfigRefusal";
    this.field = field;
  }
}

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The refusal of `field` of the key at `place` for `reason`; `field` is the path below the key (empty for the key itself). */
export const refusalAt = (place: Place, field: string, reason: string): MessagingConfigRefusal =>
  new MessagingConfigRefusal(field === "" ? place.key : `${place.key}.${field}`, reason, { source: place.source });

/**
 * A name for the type, for a message that must say what it found instead.
 * @param value the value whose type the message names
 */
export function describe(value: unknown): string {
  if (value === null) return "null";
  return Array.isArray(value) ? "an array" : typeof value;
}

/**
 * Refuses the first key of `holder` that is not in `allowed`: `where` is its path below the key of `place` (empty for the key's own).
 * A key with a leading underscore is prose, not a setting, so it is never refused.
 */
export function refuseUnknownKeys({ holder, allowed, place, where }: UnknownKeysCheck) {
  for (const key of Object.keys(holder)) {
    if (key.startsWith("_") || allowed.has(key)) continue;
    throw refusalAt(place, where === "" ? key : `${where}.${key}`, `unknown key (known: ${[...allowed].join(", ")})`);
  }
}
