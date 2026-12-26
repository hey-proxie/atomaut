// @ts-check
/**
 * It refuses a missing or bad value and never defaults one: a reader that answered a home directory when the file was absent would hide the missing file.
 * A leaf, like `project-config.ts`: it imports only `node:fs`, `node:os`, `node:path`, that module and the readers of `host-config/`, which import nothing of this file.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { HOME_CHECKOUT, SUPPORTED_SCHEMA, TICKET_ONLY_CHECKOUT } from "../project/project-config.ts";
import { testRunStateDirectory as testRunStateDirectory } from "../lib/test-runs/test-run-state.ts";
import { HostConfigRefusal, isObject, optionalPath, parseDeclarationJson, readDeclaration, requiredObject, requiredPath, requiredString } from "../host-config/declaration-fields.ts";
import { readEvents } from "../host-config/events-declaration.ts";
import { USER_ACCOUNTS, readGithub, type GithubRole } from "../host-config/github-identity.ts";
import type { RoleIdentity } from "../host-config/github-identity.types.ts";
import { readGh } from "../host-config/code-host-reading.ts";
import { readTriage } from "../host-config/triage-declaration.ts";
import type { UnitsDeclaration } from "../host-config/unit-declaration-reading.types.ts";
import { checkToolForm, readMode, readToolVersion, UNIT_SAFE_PATH } from "../host-config/tool-and-mode-reading.ts";
import { readClones, readProjects } from "../host-config/projects-and-clones-reading.ts";
import type { HostProject } from "../host-config/projects-and-clones-reading.types.ts";
import type { CheckoutFields, HomeHostCache, HostConfig } from "./host-config.types.ts";
import type { AssembledParts, HostConfigPathOptions, HostSpineParts, ReadHostFile, StateEntryOptions } from "./host-config.types.ts";

export { HostConfigRefusal } from "../host-config/declaration-fields.ts";
export { DEFAULT_RECONCILE_MINUTES, EVENTS_TUNNELS, readEvents } from "../host-config/events-declaration.ts";
export type { EventsDeclaration, EventsReceiver, EventsTunnel } from "../host-config/events-declaration.types.ts";
export { DEFAULT_TRIAGE_MIN_CONFIDENCE } from "../host-config/triage-declaration.ts";
export type { TriageDeclaration } from "../host-config/triage-declaration.types.ts";
export { GITHUB_ROLES } from "../host-config/github-identity.ts";
export type { GithubRole } from "../host-config/github-identity.ts";
export type { AppIdentity, GithubDeclaration, RoleIdentity } from "../host-config/github-identity.types.ts";
export type { GhDirectories, LeadsWorkspace } from "../host-config/code-host-reading.types.ts";
export type { HostProject } from "../host-config/projects-and-clones-reading.types.ts";
export { HOST_MODES } from "../host-config/tool-and-mode-reading.ts";
export type { HostMode } from "../host-config/tool-and-mode-reading.types.ts";
export { readBeforeTick, parseBeforeTick, readUnitsDeclaration, parseUnitsDeclaration } from "../host-config/unit-declaration-reading.ts";
export type { UnitsDeclaration } from "../host-config/unit-declaration-reading.types.ts";

export const HOST_CONFIG_ENV = "ATOMAUT_HOST";
/** Where the host's declaration is, relative to a checkout, when `$ATOMAUT_HOST` does not say. */
export const HOST_DECLARATION_PATH = ".agent-org/host.json";
/**
 * SERVICES NO CLOCK STARTS (#3025): templates whose unit is a LONG-RUNNING `Type=simple` process, so `enable --now` on the SERVICE is the only thing
 * that runs it. Everything else `host-units.ts` asks "enabled? active?" of is a timer; these get the same two questions, and the same remedy.
 * Named here rather than read off an `[Install]` section because `work-tick.service` carries one too and is a oneshot its timer starts.
 */
export const LONG_RUNNING_TEMPLATES = Object.freeze(["chairman-listen.service.in", "otel-receiver.service.in", "event-receiver.service.in", "event-tunnel.service.in", "trace-publish-serve.service.in"]);

/** A template is this suffix on the shipped name; the rendered name is `<prefix><name>` without it. */
export const TEMPLATE_SUFFIX = ".in";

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
 * Handed by the shadow-window runner (#2846) to the CANDIDATE gate it runs, naming the COPY of the state directory that candidate may read
 * (`decide(args)` has no state-directory parameter, so an environment variable is the only way to give it one). The runner makes that
 * directory and writes `SHADOW_COPY_MARKER` into it last.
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
  if (primary === undefined) throw new HostConfigRefusal("primary", `\`${host.primary}\` is not one of \`projects\``, { source: HOST_DECLARATION_PATH });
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
      throw new HostConfigRefusal(field, `it is written into the receiver's unit line, so it may not hold a space or a systemd specifier, not ${JSON.stringify(path)}`, { source: HOST_DECLARATION_PATH });
    }
  }
  return { eventsPort: String(port), eventsSecretFile: secretPath, eventsQueue: queue };
}

/**
 * The state directory of a host whose `host.json` declares no `stateDir`: the one the running unit has always used (#2799, child 5c of
 * #2623). It is the DOCUMENTED DEFAULT and the only spelling of it -- `stateFilePath` refuses without a `stateDir`, so the four readers
 * that predate it (the drain marker, the reviewer state, the shadow gate's live directory, the wake ledger) reach it through
 * `stateEntryPath`, which is the difference between "a host that says nothing keeps working" and "a host that says something is read".
 * It took the tool's name (`~/.cache/atomaut`); the `~/.cache/a11ign` it replaces is moved by the state-dir migration, so a host that
 * declares none keeps the state it had.
 */
const UNDECLARED_STATE_DIR = ".cache/atomaut";

/**
 * Where one state entry lives on THIS host for a reader that ran before `stateDir` existed. A host that declares a `stateDir` gets
 * `stateFilePath`'s answer; a host that declares none gets `${HOME}/.cache/atomaut`, the one spelling of the default the state-dir migration
 * moves the old `~/.cache/a11ign` into, so the running unit keeps its state until its `host.json` says otherwise (#2623's cut-over). `name` is `""` for the directory itself.
 * A host with NO `host.json` declares none; one that is there and cannot be read or parsed is REFUSED. With `HOME` unset the home is the account's.
 * A host with no project (ticket-only or bare, HEY-384) declares it in the host file `$ATOMAUT_HOST` names.
 * UNDER `$A11IGN_SHADOW_STATE_DIR` (the candidate gate, #2623 done-when 6) the answer is the runner's COPY, ahead of both, and `host.json` is not read.
 * IN A TEST RUN a host that declares none gets the run's directory in place of the machine's `${HOME}/.cache/atomaut` (`lib/test-runs/test-run-state.ts`, HEY-96).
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
  const directory = testRunStateDirectory(home, environment) ?? `${home ?? homedir()}/${UNDECLARED_STATE_DIR}`;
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
  if (!isAbsolute(stateDirectory)) throw new HostConfigRefusal("stateDir", `it must be an absolute path, not ${JSON.stringify(stateDirectory)}`, { source });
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
 * @param host the declaration's parsed object
 * @param source the file the value came from
 */
function refuseUnknownSchema(host: Record<string, unknown>, source: string): void {
  if (host.schema !== SUPPORTED_SCHEMA) {
    throw new HostConfigRefusal("schema", `${JSON.stringify(host.schema)} is not a schema this reader knows (${SUPPORTED_SCHEMA})`, { source });
  }
}

/**
 * @param host the declaration's parsed object
 * @param projects the projects the host serves
 * @param source the file the value came from
 * @returns the primary project's id, which is one of the projects
 */
function readPrimary(host: Record<string, unknown>, projects: HostProject[], source: string): string {
  const primary = requiredString({ from: host, name: "primary", at: "", source });
  if (projects.every((project) => project.id !== primary)) {
    throw new HostConfigRefusal("primary", `\`${primary}\` is not one of \`projects\``, { source });
  }
  return primary;
}

/**
 * @param host the declaration's parsed object
 * @param projects the projects the host serves, which the tool's path must not sit in
 * @param source the file the value came from
 * @returns the tool, its release, the state directory and the clones, each only when declared
 */
function readCheckouts(host: Record<string, unknown>, projects: HostProject[], source: string): CheckoutFields {
  const tool = optionalPath({ from: host, name: "tool", at: "", source });
  const stateDirectory = optionalPath({ from: host, name: "stateDir", at: "", source });
  const toolVersion = readToolVersion(host, tool, source);
  const clones = readClones(host, source);
  if (tool !== undefined) checkToolForm(tool, projects, source);
  return {
    ...(tool === undefined ? {} : { tool, toolVersion }),
    ...(stateDirectory === undefined ? {} : { stateDir: stateDirectory }),
    ...(clones === undefined ? {} : { clones }),
  };
}

/**
 * The host's declaration, from the fields read before it: the spine, then the checkout fields, then the rest.
 * @param host the declaration's parsed object
 * @param source the file the value came from
 * @param spine the primary project, the projects and the checkout fields read before
 * @param spine.primary the primary project's id
 * @param spine.projects the projects the host serves
 * @param spine.checkouts the tool, state directory and clones, each when declared
 */
function assembleHostConfig(host: Record<string, unknown>, source: string, { primary, projects, checkouts }: AssembledParts): Readonly<HostConfig> {
  return Object.freeze({
    ...readHostSpine(host, source, { primary, projects }),
    ...checkouts,
    ...readHostTail(host, source),
  });
}

/**
 * The home and binary directories and the code host, read in that order, with the primary project and the projects already read.
 * @param host the declaration's parsed object
 * @param source the file the value came from
 * @param spine the primary project and the projects
 * @param spine.primary the primary project's id
 * @param spine.projects the projects the host serves
 */
function readHostSpine(host: Record<string, unknown>, source: string, { primary, projects }: HostSpineParts) {
  const home = requiredPath({ from: host, name: "home", at: "", source });
  const binDirectory = requiredPath({ from: host, name: "binDir", at: "", source });
  return {
    schema: SUPPORTED_SCHEMA,
    home,
    binDir: binDirectory,
    primary,
    projects,
    gh: readGh(host, source),
  };
}

/**
 * The declaration's last fields: its mode, whether it serves tickets, its triage, its events and its GitHub identities.
 * @param host the declaration's parsed object
 * @param source the file the value came from
 */
function readHostTail(host: Record<string, unknown>, source: string) {
  return {
    ...readMode(host, source),
    ...(isObject(host.tickets) ? { servesTickets: true as const } : {}),
    triage: readTriage(host, source),
    events: readEvents(host, source),
    github: readGithub(host, source),
  };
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
 * never answered with the default `~/.cache/atomaut` -- the directory a host uses is a value of its `host.json`, not a fact of the tool.
 * @param host the host whose `stateDir` holds the file
 * @param name a file name in the state directory, as `wake.ts` and `work-gate.ts` spell it
 */
export function stateFilePath(host: Pick<HostConfig, "stateDir">, name: string) {
  if (host.stateDir === undefined) throw new HostConfigRefusal("stateDir", "it is missing; the host declares no state directory", { source: HOST_DECLARATION_PATH });
  return join(host.stateDir, name);
}

/**
 * The directory `$A11IGN_SHADOW_STATE_DIR` names, or `undefined` when it is unset (today's behaviour, byte for byte). SET AND UNUSABLE REFUSES,
 * naming the path, and never falls back: a variable that leaked into the LIVE tick's environment would otherwise point the drain marker and the
 * reviewer state at somewhere else, and the tick would go on running as though nothing had moved. A directory counts as usable only when the
 * runner made it (`SHADOW_COPY_MARKER`), which is also what the runner demands before it empties one.
 * @param environment the environment the directory is read from
 */
function shadowStateDirectory(environment: Record<string, string | undefined>) {
  const directory = environment[SHADOW_STATE_DIR_ENV];
  if (directory === undefined) return undefined;
  if (!isAbsolute(directory)) throw new HostConfigRefusal(SHADOW_STATE_DIR_ENV, `it must be an absolute path, not ${JSON.stringify(directory)}`, { source: "the environment" });
  if (!existsSync(join(directory, SHADOW_COPY_MARKER))) {
    throw new HostConfigRefusal(SHADOW_STATE_DIR_ENV, `${directory} has no ${SHADOW_COPY_MARKER}, so the shadow-window runner did not make it; only a copy it made may stand in for the state directory`, { source: "the environment" });
  }
  return directory;
}

/** The canary state's file name in the state directory. `org-health.ts` re-exports it as `CANARY_STATE_FILE` (it imports this module, not the reverse). */
export const CANARY_STATE_NAME = "machinery-canary.json";

const PLACEHOLDER = /@@([A-Za-z0-9]+)@@/g;

/**
 * Fill a template. A placeholder the values do not carry is REFUSED, so a template that grew a new one before the reader did
 * fails here and never installs a unit that still says `@@checkout@@`.
 * The rendered text is what gets installed and compared, so what runs stays a file on disk and `host:check` compares bytes.
 * @param text the template's text
 * @param values the value each placeholder name is filled with
 * @param source what to call the template in a refusal
 */
export function renderTemplate(text: string, values: Record<string, string>, source: string = "template") {
  return text.replaceAll(PLACEHOLDER, (_whole, name) => {
    if (!Object.hasOwn(values, name)) throw new HostConfigRefusal(`@@${name}@@`, "is a placeholder no value fills", { source });
    return values[name];
  });
}

/**
 * The rendered name of a shipped unit template: `work-tick.service.in` under prefix `a11ign-` is `a11ign-work-tick.service`.
 * @param shipped the shipped template's file name
 * @param prefix the project's unit-name prefix
 */
export function renderedName(shipped: string, prefix: string) {
  return `${prefix}${shipped.slice(0, -TEMPLATE_SUFFIX.length)}`;
}

/**
 * The text `~/leads/workspaces.txt` holds, from `gh.leadsWorkspaces` -- BYTE-IDENTICAL to the file the tool used to ship, since
 * `host:check` compares bytes and a different rendering would report the live host DIVERGED the day this landed. Each header
 * line is a comment, and each workspace is a comment naming its role above its id on a line BY ITSELF.
 * @param host the host whose workspaces are rendered
 */
export function leadsWorkspacesText(host: HostConfig) {
  const header = host.gh.leadsHeader.map((line) => `# ${line}\n`).join("");
  const rows = host.gh.leadsWorkspaces.map(({ id, role }) => `# ${id} ${role}\n${id}\n`).join("");
  return header + rows;
}
export type { HostConfig } from "./host-config.types.ts";
