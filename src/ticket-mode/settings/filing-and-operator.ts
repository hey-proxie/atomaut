/** The board's own settings read from the `tickets` block: the filing of detector items, the idle fill and the operator run, each with its defaults. */
import { gatherRulesOf } from "./filing-gather.ts";
import type { FilingSettings, IdleFillSettings, OperatorSettings } from "./index.types.ts";
import { DEFAULT_FILING_AFTER_HOURS, DEFAULT_FILING_DAILY_CAP, DEFAULT_IDLE_FILL, DEFAULT_OPERATOR } from "./setting-defaults.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";
import { isObject, nonNegativeInteger, positiveInteger } from "./value-readers.ts";

const FILING_KEYS: ReadonlySet<string> = new Set(["afterHours", "dailyCap", "gather", "staleDays"]);

/**
 * `tickets.filing`: absent, or an object with an optional `afterHours`, a number of hours above 0 (a fraction is allowed), an optional `dailyCap`, a whole number of 0 or more (0 files nothing), an optional `gather` (`filing-gather.ts`)
 * and an optional `staleDays`, a number of days above 0 (HEY-609). Any other key, a value that is not an object, and a value of the wrong kind are each refused by name (A11-554).
 * @param value the setting as the host file holds it
 */
export function filingOf(value: unknown): FilingSettings {
  if (value === undefined) return Object.freeze({ afterHours: DEFAULT_FILING_AFTER_HOURS, dailyCap: DEFAULT_FILING_DAILY_CAP });
  const field = "tickets.filing";
  if (!isObject(value) || Object.keys(value).some((key) => !FILING_KEYS.has(key))) throw new TicketSettingsRefusalError(field, `must be { "afterHours": <hours>, "dailyCap": <tickets>, "gather": <rules>, "staleDays": <days> }, each optional, not ${JSON.stringify(value)}`);
  const gather = gatherRulesOf(value.gather);
  const staleDays = filingStaleDays(value.staleDays);
  return Object.freeze({ afterHours: filingHours(value.afterHours), dailyCap: nonNegativeInteger(value.dailyCap, `${field}.dailyCap`, DEFAULT_FILING_DAILY_CAP), ...(gather !== undefined && { gather }), ...(staleDays !== undefined && { staleDays }) });
}

/**
 * `tickets.filing.staleDays`: a number of days above 0, or undefined when it is absent.
 * @param value the setting as the host file holds it
 */
function filingStaleDays(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new TicketSettingsRefusalError("tickets.filing.staleDays", `must be a number of days above 0, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.filing.afterHours`: a number of hours above 0, or {@link DEFAULT_FILING_AFTER_HOURS} when it is absent.
 * @param value the setting as the host file holds it
 */
function filingHours(value: unknown): number {
  if (value === undefined) return DEFAULT_FILING_AFTER_HOURS;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new TicketSettingsRefusalError("tickets.filing.afterHours", `must be a number of hours above 0, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.idleFill`: absent, or an object with an optional `enabled` (a boolean) and an optional `perDay` (a whole number of 1 or more). Any other key, a value that is not an object, and a value of the wrong kind are each refused
 * by name (A11-559).
 * @param value the setting as the host file holds it
 */
export function idleFillOf(value: unknown): IdleFillSettings {
  if (value === undefined) return DEFAULT_IDLE_FILL;
  const field = "tickets.idleFill";
  if (!isObject(value) || Object.keys(value).some((key) => key !== "enabled" && key !== "perDay")) throw new TicketSettingsRefusalError(field, `must be { "enabled": <true|false>, "perDay": <runs> }, each optional, not ${JSON.stringify(value)}`);
  if (value.enabled !== undefined && typeof value.enabled !== "boolean") throw new TicketSettingsRefusalError(`${field}.enabled`, `must be true or false, not ${JSON.stringify(value.enabled)}`);
  return Object.freeze({ enabled: value.enabled ?? DEFAULT_IDLE_FILL.enabled, perDay: positiveInteger(value.perDay, `${field}.perDay`, DEFAULT_IDLE_FILL.perDay) });
}

/**
 * `tickets.operator`: absent, or an object with optional `enabled` (a boolean), `runsPerDay` (a whole number of 0 or more; 0 runs none), `actionsPerRun` (a whole number above 0), `model` (one word) and `maxBudgetUsd` (a number above 0). An
 * other key, a value that is not an object, and a value of the wrong kind are each refused by name (A11-555).
 * @param value the setting as the host file holds it
 */
export function operatorSettingsOf(value: unknown): OperatorSettings {
  if (value === undefined) return DEFAULT_OPERATOR;
  const given = operatorBlock(value);
  return Object.freeze({
    enabled: isOperatorEnabled(given.enabled),
    runsPerDay: nonNegativeInteger(given.runsPerDay, "tickets.operator.runsPerDay", DEFAULT_OPERATOR.runsPerDay),
    actionsPerRun: positiveInteger(given.actionsPerRun, "tickets.operator.actionsPerRun", DEFAULT_OPERATOR.actionsPerRun),
    model: operatorModel(given.model),
    maxBudgetUsd: operatorBudget(given.maxBudgetUsd),
  });
}

/** `value` as the object `tickets.operator` is, with only the operator's own keys; REFUSES naming `tickets.operator` for anything else. */
function operatorBlock(value: unknown): Readonly<Record<string, unknown>> {
  if (isObject(value) && Object.keys(value).every((key) => Object.hasOwn(DEFAULT_OPERATOR, key))) return value;
  throw new TicketSettingsRefusalError("tickets.operator", `must be { "enabled": <true|false>, "runsPerDay": <runs>, "actionsPerRun": <actions>, "model": "<model>", "maxBudgetUsd": <dollars> }, each optional, not ${JSON.stringify(value)}`);
}

/** `tickets.operator.enabled`: the `value` as a boolean, or on when it is absent. */
function isOperatorEnabled(value: unknown): boolean {
  if (value === undefined) return DEFAULT_OPERATOR.enabled;
  if (typeof value !== "boolean") throw new TicketSettingsRefusalError("tickets.operator.enabled", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/** `tickets.operator.model`: the `value` as one word `claude --model` takes (a letter or digit first, then letters, digits, `.`, `_` or `-`), or {@link DEFAULT_OPERATOR}'s when it is absent. */
function operatorModel(value: unknown): string {
  if (value === undefined) return DEFAULT_OPERATOR.model;
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) throw new TicketSettingsRefusalError("tickets.operator.model", `must be one word, such as "haiku" or "sonnet", not ${JSON.stringify(value)}`);
  return value;
}

/** `tickets.operator.maxBudgetUsd`: the `value` as a number of dollars above 0, or {@link DEFAULT_OPERATOR}'s when it is absent. */
function operatorBudget(value: unknown): number {
  if (value === undefined) return DEFAULT_OPERATOR.maxBudgetUsd;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new TicketSettingsRefusalError("tickets.operator.maxBudgetUsd", `must be a number of dollars above 0, not ${JSON.stringify(value)}`);
  return value;
}
