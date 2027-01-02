/**
 * `tickets.triage` (HEY-675): whether the board judges its held findings by itself, against what goal, when it starts and what a run may spend. Absent is off, and so is every run with no goal.
 */
import type { NumberRule, TriageSettings } from "../../settings/index.types.ts";
import { TicketSettingsRefusalError } from "../../settings/settings-refusal.ts";
import { isObject } from "../../settings/value-readers.ts";

const FIELD = "tickets.triage";
const KEYS: readonly string[] = ["enabled", "act", "goal", "afterHours", "heldNotes", "whenIdle", "minHoursBetween", "maxUsd"];
/** The most characters a goal holds: a few plain sentences, which every session of a run is shown. */
export const GOAL_LIMIT = 2000;
/** What each key is when the block leaves it out. `maxUsd` is one and a half times the \$7.62 the trial of 1 January 2027 cost, rounded up. */
export const TRIAGE_DEFAULTS: TriageSettings = Object.freeze({ enabled: false, goal: "", afterHours: 12, heldNotes: 20, whenIdle: true, minHoursBetween: 4, maxUsd: 12 });

const refusal = (key: string, wants: string, value: unknown) => new TicketSettingsRefusalError(`${FIELD}.${key}`, `${wants}, not ${JSON.stringify(value)}`);

/**
 * The setting as the host file holds it, or nothing when it is absent. Any other key or value is refused by name, and so is `act` true until the board can act.
 * @param value `tickets.triage`
 */
export function triageOf(value: unknown): TriageSettings | undefined {
  if (value === undefined) return undefined;
  const given = blockOf(value);
  refuseActing(given.act);
  return Object.freeze({
    enabled: switchOf(given, "enabled"),
    goal: goalOf(given.goal),
    whenIdle: switchOf(given, "whenIdle"),
    ...numbersOf(given),
  });
}

/** The times, the count and the spend of the block, as `given` holds them. */
function numbersOf(given: Readonly<Record<string, unknown>>): Pick<TriageSettings, "afterHours" | "heldNotes" | "minHoursBetween" | "maxUsd"> {
  return {
    afterHours: numberOf(given, "afterHours", { holds: (hours) => hours > 0, wants: "must be a number of hours above 0" }),
    heldNotes: numberOf(given, "heldNotes", { holds: (notes) => Number.isSafeInteger(notes) && notes > 0, wants: "must be a whole number of 1 or more" }),
    minHoursBetween: numberOf(given, "minHoursBetween", { holds: (hours) => hours >= 0, wants: "must be a number of hours of 0 or more" }),
    maxUsd: numberOf(given, "maxUsd", { holds: (dollars) => dollars > 0, wants: "must be a number of dollars above 0" }),
  };
}

function blockOf(value: unknown): Readonly<Record<string, unknown>> {
  if (!isObject(value)) throw new TicketSettingsRefusalError(FIELD, `must be an object of ${KEYS.join(", ")}, not ${JSON.stringify(value)}`);
  const unknown = Object.keys(value).find((key) => !KEYS.includes(key) && !key.startsWith("_"));
  if (unknown !== undefined) throw new TicketSettingsRefusalError(`${FIELD}.${unknown}`, `is not a key of it: they are ${KEYS.join(", ")}`);
  return value;
}

function refuseActing(act: unknown): void {
  if (act === undefined || act === false) return;
  throw refusal("act", "must be false or left out, since a triage run only records what it would do until HEY-675 builds the acting", act);
}

function switchOf(given: Readonly<Record<string, unknown>>, key: "enabled" | "whenIdle"): boolean {
  const value = given[key] ?? TRIAGE_DEFAULTS[key];
  if (typeof value !== "boolean") throw refusal(key, "must be true or false", value);
  return value;
}

function goalOf(value: unknown = TRIAGE_DEFAULTS.goal): string {
  if (typeof value !== "string" || value.length > GOAL_LIMIT) throw refusal("goal", `must be text of at most ${GOAL_LIMIT} characters`, value);
  return value.trim();
}

function numberOf(given: Readonly<Record<string, unknown>>, key: "afterHours" | "heldNotes" | "minHoursBetween" | "maxUsd", { holds, wants }: NumberRule): number {
  const value = given[key] ?? TRIAGE_DEFAULTS[key];
  if (typeof value !== "number" || !Number.isFinite(value) || !holds(value)) throw refusal(key, wants, value);
  return value;
}
