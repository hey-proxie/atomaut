// @ts-check
/**
 * Reads the host's declaration, says where its state lives, and gives the values its unit templates are filled with.
 * It refuses a missing or bad value and never defaults one: a reader that answered a home directory when the file was absent would hide the missing file.
 * A leaf, like `project-config.ts`: it imports only `node:fs`, `node:os`, `node:path`, that module, `default-state-directory.ts` and the modules of `host-config/`, which import no code of this file.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import { HostConfigRefusalError, parseDeclarationJson, readDeclaration, requiredObject, requiredString } from "../host-config/declaration-fields.ts";
import { type GithubRole, USER_ACCOUNTS } from "../host-config/github-identity.ts";
import type { RoleIdentity } from "../host-config/github-identity.types.ts";
import { assembleHostConfig, readCheckouts, readPrimary, refuseUnknownSchema } from "../host-config/host-assembly.ts";
import { readProjects } from "../host-config/projects-and-clones-reading.ts";
import type { HostProject } from "../host-config/projects-and-clones-reading.types.ts";
import { UNIT_SAFE_PATH } from "../host-config/tool-and-mode-reading.ts";
import type { UnitsDeclaration } from "../host-config/unit-declaration-reading.types.ts";
import { testRunStateDirectory as testRunStateDirectory } from "../lib/test-runs/test-run-state.ts";
import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT } from "../project/project-config.ts";
import { defaultStateDirectory } from "./default-state-directory.ts";
import type { HomeHostCache, HostConfig, HostConfigPathOptions, ReadHostFile, StateEntryOptions } from "./host-config.types.ts";

export type { GhDirectories, LeadsWorkspace } from "../host-config/code-host-reading.types.ts";
export { HostConfigRefusalError } from "../host-config/declaration-fields.ts";
export { DEFAULT_RECONCILE_MINUTES, EVENTS_TUNNELS, readEvents } from "../host-config/events-declaration.ts";
export type { EventsDeclaration, EventsReceiver, EventsTunnel } from "../host-config/events-declaration.types.ts";
export type { GithubRole } from "../host-config/github-identity.ts";
export { GITHUB_ROLES } from "../host-config/github-identity.ts";
export type { AppIdentity, GithubDeclaration, RoleIdentity } from "../host-config/github-identity.types.ts";
export type { HostProject } from "../host-config/projects-and-clones-reading.types.ts";
export { HOST_MODES } from "../host-config/tool-and-mode-reading.ts";
export type { HostMode } from "../host-config/tool-and-mode-reading.types.ts";
export { DEFAULT_TRIAGE_MIN_CONFIDENCE } from "../host-config/triage-declaration.ts";
export type { TriageDeclaration } from "../host-config/triage-declaration.types.ts";
export { parseBeforeTick, parseUnitsDeclaration, readBeforeTick, readUnitsDeclaration } from "../host-config/unit-declaration-reading.ts";
export type { UnitsDeclaration } from "../host-config/unit-declaration-reading.types.ts";

export const HOST_CONFIG_ENV = "ATOMAUT_HOST";
/** Where the host's declaration is, relative to a checkout, when `$ATOMAUT_HOST` does not say. */
export const HOST_DECLARATION_PATH = ".agent-org/host.json";

/** The root the settings of `project`, a host project, are read from: its declared `settings`, else its `checkout` (HEY-2). */
export const settingsOf = (project: Readonly<HostProject>): string => project.settings ?? project.checkout;
/** The settings root of the primary project of `host`, or `undefined` when `primary` names none of its projects. */
export const primarySettingsOf = (host: Readonly<HostConfig>): string | undefined => {
  const primary = host.projects.find((project) => project.id === host.primary);
  return primary === undefined ? undefined : settingsOf(primary);
};

/**
 * The identity a role authenticates as on this host. A hand-built `HostConfig` that leaves `github` out is a host with no apps.
 * @param host the host whose declaration names the roles
 * @param role the role whose identity is wanted
 */
export function roleIdentity(host: HostConfig, role: GithubRole): Readonly<RoleIdentity> {
  return host.github?.identity[role] ?? USER_ACCOUNTS;
}

/**
 * Names a COPY of the state directory (#2846), which a test hands to the code it runs so that nothing reads or writes the live one. `decide(args)` has no
 * state-directory parameter, so an environment variable is the only way to give it one. Whoever makes the copy writes `SHADOW_COPY_MARKER` into it last.
 */
export const SHADOW_STATE_DIR_ENV = "A11IGN_SHADOW_STATE_DIR";
export const SHADOW_COPY_MARKER = ".shadow-copy";

/**
 * The values a template's `@@name@@` placeholders are filled from. `checkout` is the PRIMARY project's, because every tool unit
 * runs in it (`WorkingDirectory=`), and `prefix` is the project's, because the project names the units it installs.
 * @param host the host whose primary project is filled in
 * @param units the units declaration, which names the prefix
 */
export function templateValues(host: HostConfig, units: UnitsDeclaration): Record<string, string> {
  const primary = primaryProjectOf(host);
  return {
    home: host.home,
    binDir: host.binDir,
    checkout: primary.checkout,
    workersDir: host.gh.workers,
    leadsDir: host.gh.leads,
    prefix: units.prefix,
    ...eventReceiverValues(host),
  };
}

/**
 * @param host the host whose primary project is wanted
 * @returns the project the host names as its primary, which is one of its projects
 */
function primaryProjectOf(host: HostConfig): HostProject {
  const primary = host.projects.find((project) => project.id === host.primary);
  if (primary === undefined) throw new HostConfigRefusalError("primary", `\`${host.primary}\` is not one of \`projects\``, { source: HOST_DECLARATION_PATH });
  return primary;
}

/** Where the receiver's queue is, under the host's state directory (agent-org#980). */
export const EVENT_QUEUE_ENTRY = "events/queue.jsonl";

/**
 * What `event-receiver.service.in` is rendered from (agent-org#980): the port and secret path of `host.events.receiver` (#977) and the queue under the state directory. A host
 * that is not `webhook` has none of the three, so the template, which no such host ships, is REFUSED by `renderTemplate` if something renders it anyway. The values are written
 * onto an `ExecStart=` line, where a space or a systemd specifier would change what runs, so a path that holds one is refused by field name, as `checkToolForm` does for `tool`.
 * @param host @returns {Record<string, string>}
 */
function eventReceiverValues(host: HostConfig): Record<string, string> {
  const events = host.events;
  if (events?.receiver === undefined) return {};
  const { port, secretPath } = events.receiver;
  const queue = stateEntryPath(EVENT_QUEUE_ENTRY, { host, home: host.home, env: {} });
  for (const [field, path] of [["events.receiver.secretPath", secretPath], ["events.queue", queue]] as const) {
    if (!UNIT_SAFE_PATH.test(path)) {
      throw new HostConfigRefusalError(field, `it is written into the receiver's unit line, so it may not hold a space or a systemd specifier, not ${JSON.stringify(path)}`, { source: HOST_DECLARATION_PATH });
    }
  }
  return { eventsPort: String(port), eventsSecretFile: secretPath, eventsQueue: queue };
}

/**
 * Where one state entry lives on THIS host for a reader that ran before `stateDir` existed. A host that declares a `stateDir` gets
 * `stateFilePath`'s answer; a host that declares none gets `defaultStateDirectory` (`${HOME}/.local/state/atomaut`, ticket mode's too), which the state-dir migration
 * moves the older defaults into. `stateFilePath` refuses without a `stateDir`, so a reader that predates it reaches the default through here. `name` is `""` for the directory itself.
 * A host with NO `host.json` declares none; one that is there and cannot be read or parsed is REFUSED. With `HOME` unset the home is the account's.
 * A host with no project (ticket-only or bare, HEY-384) declares it in the host file `$ATOMAUT_HOST` names.
 * UNDER `$A11IGN_SHADOW_STATE_DIR` (the candidate gate, #2623 done-when 6) the answer is the runner's COPY, ahead of both, and `host.json` is not read.
 * IN A TEST RUN a host that declares none gets the run's directory in place of the machine's default (`lib/test-runs/test-run-state.ts`, HEY-96).
 * @param name the entry's name, or "" for the directory itself
 * @param where the host, home and environment the entry is looked up in
 * @param where.host the host whose `stateDir` is used, else the declared host
 * @param where.home the home directory, `HOME` by default
 * @param where.env the environment, `process.env` by default
 */
export function stateEntryPath(name: string, { host, home = process.env.HOME, env: environment = process.env }: StateEntryOptions = {}) {
  const copy = shadowStateDirectory(environment);
  if (copy !== undefined) return name === "" ? copy : join(copy, name);
  const declared = host ?? declaredHomeHost();
  if (declared?.stateDir !== undefined) return name === "" ? declared.stateDir : stateFilePath(declared, name);
  const directory = testRunStateDirectory(home, environment) ?? defaultStateDirectory(home ?? homedir());
  return name === "" ? directory : `${directory}/${name}`;
}

/** What this host declares about its state, where it has a host file. A host with no project is read for `stateDir` alone, since `parseHostConfig` refuses it. */
function declaredHomeHost(): Pick<HostConfig, "stateDir"> | undefined {
  if (HOME_CHECKOUT === TICKET_ONLY_CHECKOUT) return projectlessHost();
  return statSync(hostConfigPath(), { throwIfNoEntry: false }) === undefined ? undefined : homeHostConfig();
}

/** The host files with no project this process has read, by path: each is read once, so a running board does not change directories. */
const projectlessHosts = new Map<string, Pick<HostConfig, "stateDir">>();

/** The host file `$ATOMAUT_HOST` names, or `undefined` when it names none. Never `hostConfigPath()`'s fallback, which with a blank checkout is relative to the working directory. */
function projectlessHost(): Pick<HostConfig, "stateDir"> | undefined {
  const path = process.env[HOST_CONFIG_ENV];
  if (path === undefined || path === "") return undefined;
  const known = projectlessHosts.get(path);
  if (known !== undefined) return known;
  if (statSync(path, { throwIfNoEntry: false }) === undefined) return undefined;
  const host = readDeclaration(path, readFileSync, parseStateDeclaration);
  projectlessHosts.set(path, host);
  return host;
}

/**
 * The `stateDir` of a host file with no project. A trailing slash is accepted, as ticket settings accept it, so `optionalPath` is not used.
 * @param text the declaration's JSON text
 * @param source what to call it in a refusal
 */
function parseStateDeclaration(text: string, source: string): Pick<HostConfig, "stateDir"> {
  const host = requiredObject(parseDeclarationJson(text, source), "(file)", source);
  if (!Object.hasOwn(host, "stateDir")) return {};
  const stateDirectory = requiredString({ from: host, name: "stateDir", at: "", source });
  if (!isAbsolute(stateDirectory)) throw new HostConfigRefusalError("stateDir", `it must be an absolute path, not ${JSON.stringify(stateDirectory)}`, { source });
  return { stateDir: stateDirectory };
}

/** The host declaration this tool read, once: held in an object so the cache is a `const`. */
const homeHost: HomeHostCache = {};

/** The host this tool is running on, read once. @returns {Readonly<HostConfig>} */
export function homeHostConfig(): Readonly<HostConfig> {
  homeHost.config ??= readHostConfig();
  return homeHost.config;
}

/**
 * Read the host's declaration. An absent file is REFUSED naming the path.
 * @param path where the declaration is, `$ATOMAUT_HOST` or the checkout's file
 * @param read the function that reads the file's text
 */
export function readHostConfig(path: string = hostConfigPath(), read: ReadHostFile = readFileSync): Readonly<HostConfig> {
  return readDeclaration(path, read, parseHostConfig);
}

/**
 * Parse the host's declaration. PURE: no file is read, so a test drives every refusal with a string.
 * @param text the declaration's JSON text
 * @param source what to call it in a refusal
 */
export function parseHostConfig(text: string, source: string = HOST_DECLARATION_PATH): Readonly<HostConfig> {
  const host = requiredObject(parseDeclarationJson(text, source), "(file)", source);
  refuseUnknownSchema(host, source);
  const projects = readProjects(host, source);
  const primary = readPrimary(host, projects, source);
  return assembleHostConfig(host, source, { primary, projects, checkouts: readCheckouts(host, projects, source) });
}

/**
 * The absolute path of the host's declaration: `$ATOMAUT_HOST`, else the file in the checkout this tool runs from.
 * @param [where]
 * @param where.env the Record
 * @param where.root the string
 */
export function hostConfigPath({ env: environment = process.env, root = HOME_CHECKOUT }: HostConfigPathOptions = {}) {
  const declared = environment[HOST_CONFIG_ENV];
  return declared === undefined || declared === "" ? join(root, HOST_DECLARATION_PATH) : declared;
}

/**
 * Where one of the org's state entries lives on THIS host: under `host.json`'s `stateDir`. REFUSED when the host declares none, and
 * never answered with the default `~/.local/state/atomaut` -- the directory a host uses is a value of its `host.json`, not a fact of the tool.
 * @param host the host whose `stateDir` holds the file
 * @param name a file name in the state directory, as its writer spells it
 */
export function stateFilePath(host: Pick<HostConfig, "stateDir">, name: string) {
  if (host.stateDir === undefined) throw new HostConfigRefusalError("stateDir", "it is missing; the host declares no state directory", { source: HOST_DECLARATION_PATH });
  return join(host.stateDir, name);
}

/**
 * The directory `$A11IGN_SHADOW_STATE_DIR` names, or `undefined` when it is unset (today's behaviour, byte for byte). SET AND UNUSABLE REFUSES,
 * naming the path, and never falls back: a variable that leaked into the LIVE tick's environment would otherwise point the drain marker and the
 * reviewer state at somewhere else, and the tick would go on running as though nothing had moved. A directory counts as usable only when it is
 * marked as a copy (`SHADOW_COPY_MARKER`).
 * @param environment the environment the directory is read from
 */
function shadowStateDirectory(environment: Record<string, string | undefined>) {
  const directory = environment[SHADOW_STATE_DIR_ENV];
  if (directory === undefined) return undefined;
  if (!isAbsolute(directory)) throw new HostConfigRefusalError(SHADOW_STATE_DIR_ENV, `it must be an absolute path, not ${JSON.stringify(directory)}`, { source: "the environment" });
  if (!existsSync(join(directory, SHADOW_COPY_MARKER))) {
    throw new HostConfigRefusalError(SHADOW_STATE_DIR_ENV, `${directory} has no ${SHADOW_COPY_MARKER}, so it was not made as a copy; only a marked copy may stand in for the state directory`, { source: "the environment" });
  }
  return directory;
}

/** The canary state's file name in the state directory. `org-health.ts` re-exports it as `CANARY_STATE_FILE` (it imports this module, not the reverse). */
export const CANARY_STATE_NAME = "machinery-canary.json";

export type { HostConfig } from "./host-config.types.ts";
