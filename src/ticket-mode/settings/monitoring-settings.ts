// @ts-check
/**
 * `tickets.monitoring` (HEY-289): where the optional monitoring stack is, `docs/guide/monitoring.md`. Absent, the board reads nothing from it and sends nothing to it.
 * @module
 */
import { isAbsolute } from "node:path";

import type { DashboardFile, MonitoringSettings } from "./monitoring-settings.types.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";

const FIELD = "tickets.monitoring";
/** The parts of the block. It has one row in the schema, so what a version knows of it is read from here. */
export const KEYS: ReadonlySet<string> = new Set(["grafana", "tokenFile", "logs", "metrics", "dashboards", "dashboardFiles"]);
const SHAPE = "{ \"grafana\": \"<url>\", \"tokenFile\": \"<absolute path>\", \"logs\": \"<url>\", \"metrics\": \"<url>\", \"dashboards\": [\"<owner>/<name>\"], \"dashboardFiles\": [{ \"repository\": \"<owner>/<name>\", \"path\": \"<file>.json\", \"branch\": \"<branch>\" }] }";
/** A repository as `owner/name`, neither part being `.` or `..`: each becomes a folder. */
const REPOSITORY = /^(?!\.\.?\/)[A-Za-z0-9_.-]+\/(?!\.\.?$)[A-Za-z0-9_.-]+$/;
/** A file's path from the repository's root: it goes into the code host's address and its last part into a path here, so no part is `.` or `..`. */
const FILE_PATH = /^(?:(?!\.\.?\/)[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.json$/;
const BRANCH = /^[A-Za-z0-9._/-]+$/;
const FILE_KEYS: ReadonlySet<string> = new Set(["repository", "path", "branch"]);
const FILES_FIELD = `${FIELD}.dashboardFiles`;

/**
 * The setting as the host file holds it, or null when it is absent. Refused by name (`TicketSettingsRefusalError`): a value that is not an object, another key, an address that is not http or https, a token file that is
 * not an absolute path, one of `grafana` and `tokenFile` without the other, `dashboards` that is not a list of `owner/name` or names one twice, and `dashboardFiles` that is not a list of files, or has two files of one repository
 * with one name, or names a repository that `dashboards` names too.
 * @param value `tickets.monitoring`
 */
export function monitoringOf(value: unknown): MonitoringSettings | null {
  if (value === undefined) return null;
  const given = monitoringBlock(value);
  const settings = { grafana: addressOf(given, "grafana"), tokenFile: tokenFileOf(given.tokenFile), logs: addressOf(given, "logs"), metrics: addressOf(given, "metrics"), ...dashboardsOf(given.dashboards), ...dashboardFilesOf(given.dashboardFiles) };
  refuseNamedTwice(settings.dashboards ?? [], settings.dashboardFiles ?? []);
  if ((settings.grafana === null) !== (settings.tokenFile === null)) throw new TicketSettingsRefusalError(FIELD, "names grafana and tokenFile together, or neither: the alerts cannot be read without the token");
  return Object.freeze(settings);
}

function monitoringBlock(value: unknown): Readonly<Record<string, unknown>> {
  const isBlock = typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).every((key) => KEYS.has(key));
  if (!isBlock) throw new TicketSettingsRefusalError(FIELD, `must be ${SHAPE}, each optional, not ${JSON.stringify(value)}`);
  return value as Readonly<Record<string, unknown>>;
}

/** The address `given` names at `key`, with no slash at its end. */
function addressOf(given: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = given[key];
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^https?:\/\/[^\s?#]+$/.test(value)) throw new TicketSettingsRefusalError(`${FIELD}.${key}`, `must be an http or https address, not ${JSON.stringify(value)}`);
  return value.replace(/\/+$/, "");
}

function tokenFileOf(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || !isAbsolute(value)) throw new TicketSettingsRefusalError(`${FIELD}.tokenFile`, `must be an absolute path, not ${JSON.stringify(value)}`);
  return value;
}

/** `{ dashboards }` for the settings from `value`, or nothing when it is not set. */
function dashboardsOf(value: unknown): Pick<MonitoringSettings, "dashboards"> {
  if (value === undefined) return {};
  const isList = Array.isArray(value) && value.every((name) => typeof name === "string" && REPOSITORY.test(name));
  if (!isList) throw new TicketSettingsRefusalError(`${FIELD}.dashboards`, `must be a list of repositories as owner/name, not ${JSON.stringify(value)}`);
  const names = value as string[];
  if (new Set(names.map((name) => name.toLowerCase())).size !== names.length) throw new TicketSettingsRefusalError(`${FIELD}.dashboards`, `names a repository twice: ${JSON.stringify(value)}`);
  return { dashboards: Object.freeze([...names]) };
}

/** `{ dashboardFiles }` for the settings from `value`, or nothing when it is not set. */
function dashboardFilesOf(value: unknown): Pick<MonitoringSettings, "dashboardFiles"> {
  if (value === undefined) return {};
  if (!Array.isArray(value)) throw new TicketSettingsRefusalError(FILES_FIELD, `must be a list, not ${JSON.stringify(value)}`);
  const files = value.map((entry) => dashboardFileOf(entry));
  const places = files.map(({ repository, path }) => `${repository}/${path.slice(path.lastIndexOf("/") + 1)}`.toLowerCase());
  if (new Set(places).size !== places.length) throw new TicketSettingsRefusalError(FILES_FIELD, `names two files of one repository with one file name: ${JSON.stringify(value)}`);
  return { dashboardFiles: Object.freeze(files) };
}

function dashboardFileOf(entry: unknown): DashboardFile {
  if (!isDashboardFile(entry)) {
    throw new TicketSettingsRefusalError(FILES_FIELD, `each entry is { "repository": "<owner>/<name>", "path": "<a .json file from the root>", "branch": "<optional>" }, not ${JSON.stringify(entry)}`);
  }
  return Object.freeze({ ...entry });
}

function isDashboardFile(entry: unknown): entry is DashboardFile {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return false;
  const { repository, path, branch } = entry as Readonly<Record<string, unknown>>;
  if (Object.keys(entry).some((key) => !FILE_KEYS.has(key))) return false;
  return isMatching(REPOSITORY, repository) && isMatching(FILE_PATH, path) && (branch === undefined || isMatching(BRANCH, branch));
}

const isMatching = (pattern: RegExp, value: unknown): boolean => typeof value === "string" && pattern.test(value);

/** Refuses a repository that both `repositories` (of `dashboards`) and `files` (of `dashboardFiles`) name: each would take the other's files out of its one folder. */
function refuseNamedTwice(repositories: readonly string[], files: readonly DashboardFile[]): void {
  const whole = new Set(repositories.map((name) => name.toLowerCase()));
  const both = files.find(({ repository }) => whole.has(repository.toLowerCase()));
  if (both !== undefined) throw new TicketSettingsRefusalError(FILES_FIELD, `names ${both.repository}, which ${FIELD}.dashboards names too: a repository is in one of them`);
}
