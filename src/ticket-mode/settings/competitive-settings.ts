/**
 * `tickets.competitive` (HEY-641): whether a hard ticket may be built twice, and what that may cost. Absent is off. Every key has its default here, but `maxUsd`,
 * so nobody turns on doubled spending without naming a limit.
 */
import type { CompetitiveSettings } from "./index.types.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";
import { isObject } from "./value-readers.ts";

const FIELD = "tickets.competitive";
const KEYS: readonly string[] = ["enabled", "builders", "reviewers", "maxReviewRounds", "maxUsd", "maxMinutes", "models"];
/** A model Claude Code is given by name: a whole id, or one of its short names. */
const CLAUDE_MODEL = /^(?:claude-[\w.[\]-]+|fable|opus|sonnet|haiku)$/;
const MOST_REVIEWERS = 3;
const MOST_ROUNDS = 3;

const refusal = (key: string, wants: string, value: unknown) => new TicketSettingsRefusalError(`${FIELD}.${key}`, `${wants}, not ${JSON.stringify(value)}`);

/**
 * The setting as the host file holds it, or nothing when it is absent. Any other key or value is refused by name.
 * @param value `tickets.competitive`
 */
export function competitiveOf(value: unknown): CompetitiveSettings | undefined {
  if (value === undefined) return undefined;
  const settings = settingsOf(blockOf(value));
  if (settings.enabled && settings.maxUsd === null) throw new TicketSettingsRefusalError(`${FIELD}.maxUsd`, "is needed while enabled is true: the most one competition may spend, in dollars");
  return Object.freeze(settings);
}

/** Each key of the block `given`, read with its default. */
function settingsOf(given: Readonly<Record<string, unknown>>): CompetitiveSettings {
  return {
    enabled: enabledOf(given.enabled),
    builders: twoOf(given.builders),
    reviewers: countOf(given.reviewers, "reviewers", MOST_REVIEWERS),
    maxReviewRounds: countOf(given.maxReviewRounds, "maxReviewRounds", MOST_ROUNDS),
    maxUsd: dollarsOf(given.maxUsd),
    maxMinutes: minutesOf(given.maxMinutes),
    models: modelsOf(given.models),
  };
}

function blockOf(value: unknown): Readonly<Record<string, unknown>> {
  if (!isObject(value)) throw new TicketSettingsRefusalError(FIELD, `must be an object of ${KEYS.join(", ")}, not ${JSON.stringify(value)}`);
  const unknown = Object.keys(value).find((key) => !KEYS.includes(key) && !key.startsWith("_"));
  if (unknown !== undefined) throw new TicketSettingsRefusalError(`${FIELD}.${unknown}`, `is not a key of it: they are ${KEYS.join(", ")}`);
  return value;
}

function enabledOf(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") throw refusal("enabled", "must be true or false", value);
  return value;
}

function twoOf(value: unknown = 2): 2 {
  if (value !== 2) throw refusal("builders", "must be 2, since the comparison is of two builds", value);
  return value;
}

function countOf(value: unknown = 2, key: string, most: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > most) throw refusal(key, `must be a whole number from 1 to ${most}`, value);
  return value as number;
}

function dollarsOf(value: unknown): number | null {
  if (value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw refusal("maxUsd", "must be a number of dollars above 0", value);
  return value;
}

function minutesOf(value: unknown = 120): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) throw refusal("maxMinutes", "must be a whole number of 1 or more", value);
  return value as number;
}

function modelsOf(value: unknown): CompetitiveSettings["models"] {
  if (value === undefined) return null;
  const isPair = Array.isArray(value) && value.length === 2 && value.every((model) => typeof model === "string" && CLAUDE_MODEL.test(model));
  if (!isPair) throw refusal("models", "must be two Claude model names, one for each builder, such as [\"opus\", \"sonnet\"]", value);
  return Object.freeze([...value] as [string, string]);
}
