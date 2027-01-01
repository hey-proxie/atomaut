/** The whole-number limits of a worker's run, the fleet client's command and the CI budget, each read from the `tickets` block with its default. */
import { DEFAULT_CI_BUDGET_MINUTES } from "../ci-spend/budget.ts";
import { lineLimitsOf } from "../github-line/limits.ts";
import { DEFAULT_FLEET_COMMAND } from "../wait-on/wait-read/fleet-client.ts";
import { filingOf, idleFillOf, operatorSettingsOf } from "./filing-and-operator.ts";
import type { StallTimeoutHours, TicketSettings } from "./index.types.ts";
import { monitoringOf } from "./monitoring-settings.ts";
import type { CiLimits, CloneOrganisationLimit } from "./run-limits.types.ts";
import { DEFAULT_EVAL_TOKEN_CAP, DEFAULT_OVERLAP_RESERVE_MINUTES, DEFAULT_STALL_TIMEOUT_HOURS } from "./setting-defaults.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";
import { isObject, nonNegativeInteger, positiveInteger } from "./value-readers.ts";

/**
 * The whole-number limits on a worker's run, in the order they are checked: its idle time, the runs a suggestion needs, an eval run's tokens, its CI budget and how long an update may wait for it.
 * @param tickets the `tickets` block of the host file
 */
export function workerLimitsOf(tickets: Readonly<Record<string, unknown>>): Pick<TicketSettings, "stallMinutes" | "overlapReserveMinutes" | "stallTimeoutHours" | "filing" | "idleFill" | "operator" | "monitoring" | "suggestMinSample" | "evalTokenCap" | "ciBudgetMinutes" | "ciHoldPublic" | "cloneOrganisation" | "githubLineMinutes" | "openPullLimits" | "updateMaxDeferHours"> {
  return {
    stallMinutes: positiveInteger(tickets.stallMinutes, "tickets.stallMinutes", 30),
    overlapReserveMinutes: positiveInteger(tickets.overlapReserveMinutes, "tickets.overlapReserveMinutes", DEFAULT_OVERLAP_RESERVE_MINUTES),
    stallTimeoutHours: stallTimeoutOf(tickets.stallTimeoutHours),
    filing: filingOf(tickets.filing), idleFill: idleFillOf(tickets.idleFill), operator: operatorSettingsOf(tickets.operator), monitoring: monitoringOf(tickets.monitoring),
    suggestMinSample: positiveInteger(tickets.suggestMinSample, "tickets.suggestMinSample", 20),
    evalTokenCap: positiveInteger(tickets.evalTokenCap, "tickets.evalTokenCap", DEFAULT_EVAL_TOKEN_CAP),
    ...ciLimitsOf(tickets), ...cloneOrganisationOf(tickets), ...lineLimitsOf(tickets),
    updateMaxDeferHours: positiveInteger(tickets.updateMaxDeferHours, "tickets.updateMaxDeferHours", 2),
  };
}

/**
 * `tickets.fleetCommand`: absent (the bare `fleet`), or a non-empty list of non-empty strings, the argv the board runs before `job status <id> --json`. Anything else is refused by name (HEY-187).
 * @param value the setting as the host file holds it
 */
export function fleetCommandOf(value: unknown): readonly string[] {
  if (value === undefined) return DEFAULT_FLEET_COMMAND;
  if (!Array.isArray(value) || value.length === 0 || value.some((part) => typeof part !== "string" || part.trim() === "")) {
    throw new TicketSettingsRefusalError("tickets.fleetCommand", `must be a non-empty list of non-empty strings, the job service's client as a command, such as ["fleet"], not ${JSON.stringify(value)}`);
  }
  return Object.freeze([...value] as string[]);
}

/**
 * `tickets.stallTimeoutHours`: absent, or an object with an optional `run` and an optional `pull`, each a number of hours above 0 (a fraction is allowed). Any other key, a value that is not an object, and a value that is not a
 * positive number are each refused by name (A11-552).
 * @param value the setting as the host file holds it
 */
function stallTimeoutOf(value: unknown): StallTimeoutHours {
  if (value === undefined) return Object.freeze({ run: DEFAULT_STALL_TIMEOUT_HOURS, pull: DEFAULT_STALL_TIMEOUT_HOURS });
  const field = "tickets.stallTimeoutHours";
  if (!isObject(value) || Object.keys(value).some((key) => key !== "run" && key !== "pull")) throw new TicketSettingsRefusalError(field, `must be { "run": <hours>, "pull": <hours> }, each optional, not ${JSON.stringify(value)}`);
  return Object.freeze({ run: positiveHours(value.run, `${field}.run`), pull: positiveHours(value.pull, `${field}.pull`) });
}

/**
 * A number of hours above 0 read from the host file, or {@link DEFAULT_STALL_TIMEOUT_HOURS} when it is absent.
 * @param value the setting as the host file holds it
 * @param field the setting's name, for the refusal
 */
function positiveHours(value: unknown, field: string): number {
  if (value === undefined) return DEFAULT_STALL_TIMEOUT_HOURS;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new TicketSettingsRefusalError(field, `must be a number of hours above 0, not ${JSON.stringify(value)}`);
  return value;
}

/** `tickets.cloneOrganisation` of the `tickets` block: true or false, refused by name; absent, no key, which reads as false. The board's start reads it, and so does each question whether it may clone (`worktree-ready/clone-organisation.ts`). */
export function cloneOrganisationOf(tickets: Readonly<Record<string, unknown>>): CloneOrganisationLimit {
  const { cloneOrganisation } = tickets;
  if (cloneOrganisation === undefined) return {};
  if (typeof cloneOrganisation !== "boolean") throw new TicketSettingsRefusalError("tickets.cloneOrganisation", `must be true or false, not ${JSON.stringify(cloneOrganisation)}`);
  return { cloneOrganisation };
}

/** The two CI keys of the `tickets` block: `ciBudgetMinutes` and `ciHoldPublic`, refused by name. The board's start reads them with this, and so does each CI sweep (`ci-spend/live-settings.ts`). */
export function ciLimitsOf(tickets: Readonly<Record<string, unknown>>): CiLimits {
  const ciHoldPublic = tickets.ciHoldPublic === undefined ? false : tickets.ciHoldPublic;
  if (typeof ciHoldPublic !== "boolean") throw new TicketSettingsRefusalError("tickets.ciHoldPublic", `must be true or false, not ${JSON.stringify(ciHoldPublic)}`);
  return { ciBudgetMinutes: nonNegativeInteger(tickets.ciBudgetMinutes, "tickets.ciBudgetMinutes", DEFAULT_CI_BUDGET_MINUTES), ciHoldPublic };
}
