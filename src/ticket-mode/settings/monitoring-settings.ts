// @ts-check
/**
 * `tickets.monitoring` (HEY-289): where the optional monitoring stack is, `docs/guide/monitoring.md`. Absent, the board reads nothing from it and sends nothing to it.
 * @module
 */
import { isAbsolute } from "node:path";
import { TicketSettingsRefusal } from "./settings-refusal.ts";
import type { MonitoringSettings } from "./monitoring-settings.types.ts";

const FIELD = "tickets.monitoring";
/** The parts of the block. It has one row in the schema, so what a version knows of it is read from here. */
export const KEYS: ReadonlySet<string> = new Set(["grafana", "tokenFile", "logs", "metrics", "dashboards"]);
const SHAPE = "{ \"grafana\": \"<url>\", \"tokenFile\": \"<absolute path>\", \"logs\": \"<url>\", \"metrics\": \"<url>\", \"dashboards\": [\"<owner>/<name>\"] }";
/** A repository as `owner/name`, neither part being `.` or `..`: each becomes a folder. */
const REPOSITORY = /^(?!\.\.?\/)[A-Za-z0-9_.-]+\/(?!\.\.?$)[A-Za-z0-9_.-]+$/;

/**
 * The setting as the host file holds it, or null when it is absent. Refused by name (`TicketSettingsRefusal`): a value that is not an object, another key, an address that is not http or https, a token file that is
 * not an absolute path, one of `grafana` and `tokenFile` without the other, and `dashboards` that is not a list of `owner/name` or names one twice.
 * @param value `tickets.monitoring`
 */
export function monitoringOf(value: unknown): MonitoringSettings | null {
  if (value === undefined) return null;
  const given = monitoringBlock(value);
  const settings = { grafana: addressOf(given, "grafana"), tokenFile: tokenFileOf(given.tokenFile), logs: addressOf(given, "logs"), metrics: addressOf(given, "metrics"), ...dashboardsOf(given.dashboards) };
  if ((settings.grafana === null) !== (settings.tokenFile === null)) throw new TicketSettingsRefusal(FIELD, "names grafana and tokenFile together, or neither: the alerts cannot be read without the token");
  return Object.freeze(settings);
}

function monitoringBlock(value: unknown): Readonly<Record<string, unknown>> {
  const isBlock = typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).every((key) => KEYS.has(key));
  if (!isBlock) throw new TicketSettingsRefusal(FIELD, `must be ${SHAPE}, each optional, not ${JSON.stringify(value)}`);
  return value as Readonly<Record<string, unknown>>;
}

/** The address `given` names at `key`, with no slash at its end. */
function addressOf(given: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = given[key];
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^https?:\/\/[^\s?#]+$/.test(value)) throw new TicketSettingsRefusal(`${FIELD}.${key}`, `must be an http or https address, not ${JSON.stringify(value)}`);
  return value.replace(/\/+$/, "");
}

function tokenFileOf(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || !isAbsolute(value)) throw new TicketSettingsRefusal(`${FIELD}.tokenFile`, `must be an absolute path, not ${JSON.stringify(value)}`);
  return value;
}

/** `{ dashboards }` for the settings from `value`, or nothing when it is not set. */
function dashboardsOf(value: unknown): Pick<MonitoringSettings, "dashboards"> {
  if (value === undefined) return {};
  const isList = Array.isArray(value) && value.every((name) => typeof name === "string" && REPOSITORY.test(name));
  if (!isList) throw new TicketSettingsRefusal(`${FIELD}.dashboards`, `must be a list of repositories as owner/name, not ${JSON.stringify(value)}`);
  const names = value as string[];
  if (new Set(names.map((name) => name.toLowerCase())).size !== names.length) throw new TicketSettingsRefusal(`${FIELD}.dashboards`, `names a repository twice: ${JSON.stringify(value)}`);
  return { dashboards: Object.freeze([...names]) };
}
