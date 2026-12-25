// @ts-check
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ChoicePart } from "../config-schema/config-schema.types.ts";
import { pluginProblems } from "../plugin-settings/plugins.ts";
import { hostFactsOf } from "../plugin-settings/plugin-contract.ts";
import { ticketFolder } from "../ticket-source/ticket-paths.ts";
import { HOST_FILE_ENV } from "../settings/settings.ts";
import type { TicketSettings } from "../settings/settings.ts";
import { hostLevelRefusal, isTicketOnly, projectRefusal, refusalOf, ticketsRefusal } from "./settings-verdict.ts";
import type { Json } from "./settings-verdict.ts";
import { isObject } from "./json-value.ts";
import { settingsView } from "./settings-view.ts";
import type { Section, View } from "./settings-view.ts";
import { defaultSchema, keysOfOtherPlugins } from "../../plugins/schema.ts";
import type { ProblemOptions } from "../plugin-settings/plugins.types.ts";

/** The models and efforts the board offers, which a saved choice is held to. */
export const MODELS = ["opus", "sonnet", "haiku"];
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

export type SettingsReadOptions = Readonly<{
  /** The host file `ATOMAUT_HOST` names, read now. */
  hostPath: string;
  /** The project's declaration, when it is not the one this process serves (a test's); else the declaration under `HOME_SETTINGS`. */
  projectPath?: string;
  settings: TicketSettings;
  /** The queue file, and the number of workers the queue holds: its own `max`, else the one the board was made with. */
  queuePath: string;
  queueMax: number;
  choicePath: string;
  /** Claude Code's install record, when it is not the default one. */
  pluginRecord?: string;
  /** What the plugins' contract rows read the release and the path through, when not the machine's programs: the instance's request thread spawns nothing on a read (A11-282). */
  problems?: Pick<ProblemOptions, "agentOrgVersion" | "onPath">;
  /** Loads `project-config.ts`: the default is the import. A test passes one that fails, to see the failure is shown and not hidden. */
  loadProject?: () => Promise<ProjectConfig>;
}>;

export type ProjectConfig = typeof import("../../project/project-config.ts");
type Sections = Readonly<{ host: Section; tickets: Section; project: Section; notes: readonly string[]; hostWriter: Readonly<{ writerModel?: string; writerEffort?: string }>; hostRaw: Readonly<Record<string, unknown>> | null }>;

/** The note a machine that names no primary gets: it is a board-only machine, and not an error. */
const NO_PROJECT = "This machine declares no project: its host file names no primary, so no project.json is read.";

/**
 * `project-config.ts`, loaded now. Its import resolves the project of this process, and a machine whose project cannot be resolved refuses here.
 * The import is lazy because it resolves a project when imported, and a ticket-only machine has none, so it is imported only where the host file is not ticket-only.
 */
const loadProjectConfigModule = (): Promise<ProjectConfig> => import("../../project/project-config.ts");

/**
 * The Settings page's view, read now from the files it describes. A refused file is a refusal in the view, and the rest of the view still draws. The host file's refusal stands for the tickets block too: with no file there are no ticket keys to draw.
 * @param options the paths of the files to read, and what the board was made with
 */
export async function readSettingsView(options: SettingsReadOptions): Promise<View> {
  const file = hostFile(options.hostPath);
  if ("refusal" in file) {
    const host: Section = { file: "host.json", raw: null, refusal: file.refusal };
    return viewOver(options, { host, tickets: { file: "host.json (tickets)", raw: null, refusal: null }, project: { file: "project.json", raw: null, refusal: null }, notes: [], hostWriter: {}, hostRaw: null });
  }
  const project = await projectSection(options, file.host);
  return viewOver(options, { host: await hostSection(file.text, options.hostPath, file.host), tickets: ticketsSection(file.host), project: project.section, notes: project.notes,
    hostWriter: writerOfHost(file.host), hostRaw: file.host });
}

/**
 * The host file's text and parsed object, or the refusal that says why it cannot be read.
 * @param hostPath the host file's path, which the environment names
 */
function hostFile(hostPath: string): { text: string; host: Json } | { refusal: string } {
  const text = readOrNull(hostPath);
  if (text === null) return { refusal: `ticket mode: \`${HOST_FILE_ENV}\` names ${hostPath}, which cannot be read` };
  const host = objectOf(text);
  if (host === null) return { refusal: `ticket mode: \`${HOST_FILE_ENV}\` names ${hostPath}, which is not valid JSON` };
  return { text, host };
}

/**
 * The parsed JSON object of `text`, or null when it is not one.
 * @param text the file's text, or null when it was not read
 */
function objectOf(text: string | null): Json | null {
  if (text === null) return null;
  return parseObjectOrNull(text);
}

function parseObjectOrNull(text: string): Json | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The text of a file, or null when it cannot be read.
 * @param path the file to read
 */
function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/**
 * The project's declaration as `parseProjectDeclaration` reads it. The note that this machine declares no project is for a ticket-only host, and for a
 * process with no project checkout to read. Any other failure to resolve or read the project is a refusal of the project section, which says why.
 * @param options the paths and loader the read was given
 * @param host the host file's parsed object
 */
async function projectSection(options: SettingsReadOptions, host: Json): Promise<Readonly<{ section: Section; notes: readonly string[] }>> {
  const resolved = await projectPathOrRefusal(options, host);
  if ("refusal" in resolved) return { section: { file: "project.json", raw: null, refusal: resolved.refusal }, notes: [] };
  if (resolved.path === null) return { section: { file: "project.json", raw: null, refusal: null }, notes: [NO_PROJECT] };
  return { section: await declarationOf(resolved.path), notes: [] };
}

async function projectPathOrRefusal(options: SettingsReadOptions, host: Json): Promise<{ path: string | null } | { refusal: string }> {
  try {
    return { path: await projectPathOf(options, host) };
  } catch (error) {
    return { refusal: refusalOf(error) };
  }
}

/**
 * A declaration read by `parseProjectDeclaration`, as its section: the file's own object, and its refusal when it names one.
 * @param path the declaration's file
 */
async function declarationOf(path: string): Promise<Section> {
  const text = readOrNull(path);
  if (text === null) return { file: "project.json", raw: null, refusal: `${path}: the declaration cannot be read` };
  return { file: "project.json", raw: objectOf(text), refusal: await projectRefusal(text, path) };
}

/**
 * The path of the project declaration the Settings page reads and a save edits: `projectPath` when one is named (a test's), else the primary project's
 * `.agent-org/project.json`, under its settings root (HEY-2). Null when this machine declares no project, so there is no file to read or to edit. Throws when the project cannot be resolved.
 * @param options the project path and loader the read was given
 * @param host the host file's parsed object
 */
export async function projectPathOf(options: Pick<SettingsReadOptions, "projectPath" | "loadProject">, host: Json): Promise<string | null> {
  if (options.projectPath === undefined && isTicketOnly(host)) return null;
  const config = await (options.loadProject ?? loadProjectConfigModule)();
  if (options.projectPath === undefined && config.HOME_SETTINGS === config.TICKET_ONLY_CHECKOUT) return null;
  return options.projectPath ?? join(config.HOME_SETTINGS, config.PROJECT_DECLARATION_PATH);
}

/**
 * The host file's top level, read by `parseHostConfig`, unless the file is a ticket-only one, which names no project to read it against.
 * @param text the host file's text
 * @param hostPath the host file's path
 * @param host the host file's parsed object
 */
async function hostSection(text: string, hostPath: string, host: Json): Promise<Section> {
  return { file: "host.json", raw: host, refusal: await hostLevelRefusal(text, hostPath, host) };
}

/**
 * The view over what was read: the sections, the choice saved, the number of workers and its source, and the plugins the board runs with and their contracts. Tracker rows that only the trackers this host does not name declare are not in use here.
 * @param options the read's options, with what the board was made with
 * @param sections what was read from each file
 */
function viewOver(options: SettingsReadOptions, sections: Sections): View {
  const plugins = pluginsOf(options);
  return settingsView({
    entries: defaultSchema(),
    host: sections.host, tickets: sections.tickets, project: sections.project, notes: sections.notes,
    choice: { saved: savedChoice(options.choicePath), host: sections.hostWriter },
    queue: queueOf(options, sections),
    plugins: plugins.states, contract: plugins.rows, exists: existsSync,
    otherPlugins: keysOfOtherPlugins("tracker", options.settings.providers.blocks.tracker.provider),
  });
}

function pluginsOf(options: SettingsReadOptions): ReturnType<typeof pluginProblems> {
  const pluginRecord = options.pluginRecord === undefined ? {} : { record: options.pluginRecord };
  return pluginProblems({ wanted: options.settings.plugins, folder: ticketFolder(options.settings, "<ticket>"), host: hostFactsOf(options.settings) }, { ...options.problems, ...pluginRecord });
}

function queueOf(options: SettingsReadOptions, sections: Sections): { max: number; source: "queue.json" | "host.json" | "built-in default" } {
  return { max: options.queueMax, source: maxSource(options.queuePath, sections.hostRaw ?? {}) };
}

/**
 * The saved choice parts this board offers, each one only when the file names one it offers.
 * @param path the choice file
 */
function savedChoice(path: string): Partial<Record<ChoicePart, string>> {
  const saved = objectOf(readOrNull(path)) ?? {};
  const offered = (part: ChoicePart, allowed: readonly string[]) => (typeof saved[part] === "string" && allowed.includes(saved[part]) ? { [part]: saved[part] } : {});
  return { ...offered("model", MODELS), ...offered("effort", EFFORTS), ...offered("planModel", MODELS), ...offered("planEffort", EFFORTS), ...offered("writerModel", MODELS), ...offered("writerEffort", EFFORTS) };
}

/** Where the number of workers comes from: the queue file when it names one, else the host file's `tickets.max`, else the built-in default.
 * @param queuePath the queue file's path
 * @param host the host file's parsed object
 */
function maxSource(queuePath: string, host: Json): "queue.json" | "host.json" | "built-in default" {
  const queue = objectOf(readOrNull(queuePath));
  if (queue !== null && typeof queue.max === "number") return "queue.json";
  return isObject(host.tickets) && host.tickets.max !== undefined ? "host.json" : "built-in default";
}

/**
 * The `tickets` block, read by `parseTicketSettings`, with the block (or none) as its raw.
 * @param host the host file's parsed object
 */
function ticketsSection(host: Json): Section {
  const raw = isObject(host.tickets) ? host.tickets : {};
  return { file: "host.json (tickets)", raw, refusal: ticketsRefusal(host) };
}

/** The host file's writer model and effort, when its `tickets.writer` names them: what a choice made nowhere else falls back to.
 * @param host the host file's parsed object
 */
function writerOfHost(host: Json): Readonly<{ writerModel?: string; writerEffort?: string }> {
  const writer = isObject(host.tickets) && isObject(host.tickets.writer) ? host.tickets.writer : {};
  return {
    ...(typeof writer.model === "string" ? { writerModel: writer.model } : {}),
    ...(typeof writer.effort === "string" ? { writerEffort: writer.effort } : {}),
  };
}

