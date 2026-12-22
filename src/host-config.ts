// @ts-check
// #2620 (child 3f of #69): THE ONE READER OF THE MACHINE'S FACTS, `host.json` (ADR 0040, decision 3), and of the small `units`
// block the project's declaration adds for the tool's own unit files (decision 9).
//
// `agent-org` is becoming a project-agnostic tool. What a HOST knows and no repository can -- where a checkout is, where the
// `gh` account directories are, which workspaces act as the leads account -- was written into the tool's sources and unit files
// as absolute home-directory paths, and this module is where it now comes from. The three tool units and the routing wrapper are TEMPLATES
// (`packages/agent-org/host/*.in`, and `gh` under its own name; `@@name@@` placeholders) that `renderTemplate` fills from `templateValues`, and
// `host-units.ts` compares and installs the RENDERED text, so what runs is still a file on disk and `host:check` still compares
// bytes (0039 item 6: the installed copy is the program).
//
// IT REFUSES, IT NEVER DEFAULTS, like `project-config.ts` and for the same reason: a reader that answered a11ign's home
// directory when the file was absent would make "the tool names no a11ign host path" true of the SOURCE and false of the
// BEHAVIOUR. There is deliberately no `DEFAULT_*` constant here. The one thing that is not a value is WHERE the file is:
// `$ATOMAUT_HOST`, else the file beside the project's declaration in the checkout this tool runs from. No unit sets that
// variable yet (rows 4 and 5 install it), and the running units are untouched.
//
// A LEAF, like `project-config.ts`: `node:fs`, `node:os`, `node:path`, that module and the small helpers imported below.
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { HOME_CHECKOUT, HOME_SETTINGS, PROJECT_DECLARATION_PATH, SUPPORTED_SCHEMA, TICKET_ONLY_CHECKOUT } from "./project-config.ts";
import { testRunStateDir } from "./lib/test-run-state.ts";
import { DEFAULT_RECONCILE_MINUTES, EVENTS_TUNNELS, EVENT_QUEUE_ENTRY, GITHUB_ROLES, HOST_DECLARATION_PATH, HostConfigRefusal, NOT_A_COMMAND, SHADOW_STATE_DIR_ENV, TRIAGE_PROVIDERS, UNDECLARED_STATE_DIR, UNIT_SAFE_PATH, appSlug, checkToolForm, codeHostSetting, describe, githubId, hostConfigPath, noteIgnoredAppField, optionalPath, readDeclaration, readMinConfidence, readPublicUrl, readReceiver, readReconcileMinutes, readToolVersion, requiredList, requiredObject, requiredPath, requiredString, stateFilePath } from "./host-config-reading.ts";
import type { EventsDeclaration, EventsReceiver, EventsTunnel, EventsTunnelFacts, GhDirectories, GithubDeclaration, GithubRole, HostConfig, HostProject, RoleIdentity, TriageDeclaration, UnitsDeclaration } from "./host-config-reading.ts";
export { CANARY_STATE_NAME, DEFAULT_RECONCILE_MINUTES, DEFAULT_TRIAGE_MIN_CONFIDENCE, EVENTS_TUNNELS, EVENT_QUEUE_ENTRY, GITHUB_ROLES, HOST_CONFIG_ENV, HOST_DECLARATION_PATH, HostConfigRefusal, LONG_RUNNING_TEMPLATES, SHADOW_STATE_DIR_ENV, TEMPLATE_SUFFIX, hostConfigPath, leadsWorkspacesText, legacyCacheEntryPath, primarySettingsOf, renderedName, settingsOf, stateFilePath } from "./host-config-reading.ts";
export type { AppIdentity, EventsDeclaration, EventsReceiver, EventsTunnel, GhDirectories, GithubDeclaration, GithubRole, HostConfig, HostProject, LeadsWorkspace, RoleIdentity, TriageDeclaration, UnitsDeclaration } from "./host-config-reading.ts";

const USER_ACCOUNTS: Readonly<RoleIdentity> = Object.freeze({ mode: "user-accounts" });

/**
 * The identity a role authenticates as on this host. A hand-built `HostConfig` that leaves `github` out is a host with no apps.
 * @param host @param {GithubRole} role
 */
export function roleIdentity(host: HostConfig, role: GithubRole): Readonly<RoleIdentity> {
  return host.github?.identity[role] ?? USER_ACCOUNTS;
}

const NONE: Readonly<TriageDeclaration> = Object.freeze({ provider: "none" });

const POLL: Readonly<EventsDeclaration> = Object.freeze({ source: "poll" });

let homeHost: Readonly<HostConfig> | undefined;

/**
 * @param [root] the project's settings root @param {(path: string, encoding: "utf8") => string} [read]
 * @returns
 */
export function readUnitsDeclaration(root: string = HOME_SETTINGS, read: (path: string, encoding: "utf8") => string = readFileSync): Readonly<UnitsDeclaration> {
  return readDeclaration(join(root, PROJECT_DECLARATION_PATH), read, parseUnitsDeclaration);
}

/**
 * The `units` block of a project's declaration: the prefix its unit names carry, the workflow the tool's board-report unit
 * dispatches, and `own` -- the unit files the PROJECT keeps in `.agent-org/units/` (decision 9's partition). Read HERE and not in `project-config.ts` because this is the only reader of these two fields, and that module is
 * imported by 31 files that need neither.
 * @param text @param {string} [source]
 * @returns
 */
export function parseUnitsDeclaration(text: string, source: string = PROJECT_DECLARATION_PATH): Readonly<UnitsDeclaration> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new HostConfigRefusal("(file)", "it is not valid JSON", source, { cause });
  }
  const units = requiredObject(requiredObject(parsed, "(file)", source).units, "units", source);
  const prefix = requiredString(units, "prefix", "units.", source);
  if (!/^[A-Za-z0-9._-]+$/.test(prefix)) {
    throw new HostConfigRefusal("units.prefix", `it must be a non-empty unit-name prefix, not ${JSON.stringify(prefix)}`, source);
  }
  const boardReportWorkflow = requiredString(units, "boardReportWorkflow", "units.", source);
  if (boardReportWorkflow === "") throw new HostConfigRefusal("units.boardReportWorkflow", "it is empty", source);
  const own = requiredList(units, "own", "units.", source).map((name, index) => {
    if (typeof name !== "string" || !/\.(service|timer)$/.test(name)) {
      throw new HostConfigRefusal(`units.own[${index}]`, `it must be the file name of a .service or .timer, not ${JSON.stringify(name)}`, source);
    }
    return name;
  });
  return Object.freeze({ prefix, boardReportWorkflow, own });
}

/**
 * @param settings the project's settings root @param {(path: string, encoding: "utf8") => string} [read]
 * @returns
 */
export function readBeforeTick(settings: string, read: (path: string, encoding: "utf8") => string = readFileSync): string | null {
  return readDeclaration(join(settings, PROJECT_DECLARATION_PATH), read, parseBeforeTick);
}

/**
 * The command a project asks the host to run before each tick, from its declaration -- `pnpm run primary:update` for a11ign, so its
 * primary keeps moving now the tool no longer lives in it (ADR 0040, decision 3). ABSENT reads as `null` (a project may need none),
 * and a present value that is not a command is refused naming the field. PURE: the text is handed in.
 * @param text @param {string} [source] @returns {string | null}
 */
export function parseBeforeTick(text: string, source: string = PROJECT_DECLARATION_PATH): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new HostConfigRefusal("(file)", "it is not valid JSON", source, { cause });
  }
  const declaration = requiredObject(parsed, "(file)", source);
  if (!Object.hasOwn(declaration, "beforeTick")) return null;
  const command = requiredString(declaration, "beforeTick", "", source);
  if (command.trim() !== command || command === "" || NOT_A_COMMAND.test(command)) {
    throw new HostConfigRefusal("beforeTick", `it must be one command with no shell syntax and no systemd specifier, not ${JSON.stringify(command)}`, source);
  }
  return command;
}

export const SHADOW_COPY_MARKER = ".shadow-copy";

/**
 * The values a template's `@@name@@` placeholders are filled from. `checkout` is the PRIMARY project's, because every tool unit
 * runs in it (`WorkingDirectory=`), and `prefix` is the project's, because the project names the units it installs.
 * @param host @param {UnitsDeclaration} units
 * @returns
 */
export function templateValues(host: HostConfig, units: UnitsDeclaration): Record<string, string> {
  const primary = host.projects.find((project) => project.id === host.primary);
  if (primary === undefined) throw new HostConfigRefusal("primary", `\`${host.primary}\` is not one of \`projects\``, HOST_DECLARATION_PATH);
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
      throw new HostConfigRefusal(field, `it is written into the receiver's unit line, so it may not hold a space or a systemd specifier, not ${JSON.stringify(path)}`, HOST_DECLARATION_PATH);
    }
  }
  return { eventsPort: String(port), eventsSecretFile: secretPath, eventsQueue: queue };
}

/**
 * Where one state entry lives on THIS host for a reader that ran before `stateDir` existed. A host that declares a `stateDir` gets
 * `stateFilePath`'s answer; a host that declares none gets `${HOME}/.cache/atomaut`, the one spelling of the default the state-dir migration
 * moves the old `~/.cache/a11ign` into, so the running unit keeps its state until its `host.json` says otherwise (#2623's cut-over). `name` is `""` for the directory itself.
 * A host with NO `host.json` declares none; one that is there and cannot be read or parsed is REFUSED. With `HOME` unset the home is the account's.
 * UNDER `$A11IGN_SHADOW_STATE_DIR` (the candidate gate, #2623 done-when 6) the answer is the runner's COPY, ahead of both, and `host.json` is not read.
 * IN A TEST RUN a host that declares none gets the run's directory in place of the machine's `${HOME}/.cache/atomaut` (`lib/test-run-state.ts`, HEY-96).
 * @param name @param {{ host?: Pick<HostConfig, "stateDir">, home?: string | undefined, env?: Record<string, string | undefined> }} [where]
 */
export function stateEntryPath(name: string, { host, home = process.env.HOME, env = process.env }: { host?: Pick<HostConfig, "stateDir">; home?: string | undefined; env?: Record<string, string | undefined>; } = {}) {
  const copy = shadowStateDir(env);
  if (copy !== undefined) return name === "" ? copy : join(copy, name);
  const declared = host ?? declaredHomeHost();
  if (declared?.stateDir !== undefined) return name === "" ? declared.stateDir : stateFilePath(declared, name);
  const directory = testRunStateDir(home, env) ?? `${home ?? homedir()}/${UNDECLARED_STATE_DIR}`;
  return name === "" ? directory : `${directory}/${name}`;
}

/** This host's declaration where it has one: a ticket-only run has none to read, and neither has a project with no `host.json`. */
function declaredHomeHost(): Readonly<HostConfig> | undefined {
  if (HOME_CHECKOUT === TICKET_ONLY_CHECKOUT) return undefined;
  return statSync(hostConfigPath(), { throwIfNoEntry: false }) === undefined ? undefined : homeHostConfig();
}

/** The host this tool is running on, read once. @returns {Readonly<HostConfig>} */
export function homeHostConfig(): Readonly<HostConfig> {
  homeHost ??= readHostConfig();
  return homeHost;
}

/**
 * Read the host's declaration. An absent file is REFUSED naming the path.
 * @param [path] @param {(path: string, encoding: "utf8") => string} [read]
 * @returns
 */
export function readHostConfig(path: string = hostConfigPath(), read: (path: string, encoding: "utf8") => string = readFileSync): Readonly<HostConfig> {
  return readDeclaration(path, read, parseHostConfig);
}

/**
 * Parse the host's declaration. PURE: no file is read, so a test drives every refusal with a string.
 * @param text @param {string} [source] what to call it in a refusal
 * @returns
 */
export function parseHostConfig(text: string, source: string = HOST_DECLARATION_PATH): Readonly<HostConfig> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new HostConfigRefusal("(file)", "it is not valid JSON", source, { cause });
  }
  const host = requiredObject(parsed, "(file)", source);
  if (host.schema !== SUPPORTED_SCHEMA) {
    throw new HostConfigRefusal("schema", `${JSON.stringify(host.schema)} is not a schema this reader knows (${SUPPORTED_SCHEMA})`, source);
  }
  const projects = readProjects(host, source);
  const primary = requiredString(host, "primary", "", source);
  if (!projects.some((project) => project.id === primary)) {
    throw new HostConfigRefusal("primary", `\`${primary}\` is not one of \`projects\``, source);
  }
  const tool = optionalPath(host, "tool", "", source);
  const stateDir = optionalPath(host, "stateDir", "", source);
  const toolVersion = readToolVersion(host, tool, source);
  const clones = readClones(host, source);
  if (tool !== undefined) checkToolForm(tool, projects, source);
  return Object.freeze({
    schema: SUPPORTED_SCHEMA,
    home: requiredPath(host, "home", "", source),
    binDir: requiredPath(host, "binDir", "", source),
    primary,
    projects,
    gh: readGh(host, source),
    ...(tool === undefined ? {} : { tool, toolVersion }),
    ...(stateDir === undefined ? {} : { stateDir }),
    ...(clones === undefined ? {} : { clones }),
    triage: readTriage(host, source),
    events: readEvents(host, source),
    github: readGithub(host, source),
  });
}

/**
 * `clones` (#2969, read here by #2991 so `host.json` has one reader): where the clone of each KEYED code repository lives, by key. A
 * clone is a machine fact no repository can know, and it is not a `projects` entry. ABSENT is a host with no keyed repository; a
 * declared one is refused like any path, so a relative clone never reaches a `git -C`.
 * @param host @param {string} source @returns {Readonly<Record<string, string>> | undefined}
 */
function readClones(host: Record<string, unknown>, source: string): Readonly<Record<string, string>> | undefined {
  if (!Object.hasOwn(host, "clones")) return undefined;
  const clones = requiredObject(host.clones, "clones", source);
  return Object.freeze(Object.fromEntries(Object.keys(clones).map((key) => [key, requiredPath(clones, key, "clones.", source)])));
}

/** @param host @param {string} source @returns {GhDirectories} */
function readGh(host: Record<string, unknown>, source: string): GhDirectories {
  const { value, at } = codeHostSetting(host, "gh", source);
  const gh = requiredObject(value, at, source);
  const header = requiredList(gh, "leadsHeader", `${at}.`, source).map((line, index) => {
    if (typeof line !== "string") throw new HostConfigRefusal(`${at}.leadsHeader[${index}]`, `it must be a string, not ${describe(line)}`, source);
    return line;
  });
  const workspaces = requiredList(gh, "leadsWorkspaces", `${at}.`, source).map((entry, index) => {
    const entryAt = `${at}.leadsWorkspaces[${index}].`;
    const workspace = requiredObject(entry, `${at}.leadsWorkspaces[${index}]`, source);
    const id = requiredString(workspace, "id", entryAt, source);
    if (!/^\S+$/.test(id)) throw new HostConfigRefusal(`${entryAt}id`, `it must be one word, not ${JSON.stringify(id)}`, source);
    return { id, role: requiredString(workspace, "role", entryAt, source) };
  });
  return {
    workers: requiredPath(gh, "workers", `${at}.`, source),
    leads: requiredPath(gh, "leads", `${at}.`, source),
    leadsHeader: header,
    leadsWorkspaces: workspaces,
  };
}

/** @param host @param {string} source @returns {HostProject[]} */
function readProjects(host: Record<string, unknown>, source: string): HostProject[] {
  const list = requiredList(host, "projects", "", source);
  if (list.length === 0) throw new HostConfigRefusal("projects", "it is empty; a host serves at least one project", source);
  const seen = new Set();
  return list.map((entry, index) => {
    const at = `projects[${index}].`;
    const project = requiredObject(entry, `projects[${index}]`, source);
    const id = requiredString(project, "id", at, source);
    if (id === "" || seen.has(id)) throw new HostConfigRefusal(`${at}id`, id === "" ? "it is empty" : `\`${id}\` is declared twice`, source);
    seen.add(id);
    const checkout = requiredPath(project, "checkout", at, source);
    const settings = optionalPath(project, "settings", at, source);
    return settings === undefined ? { id, checkout } : { id, checkout, settings };
  });
}

/**
 * HOW EACH ROLE AUTHENTICATES (#4900, the chairman's direction on the row): `github.identity` names, per role, `user-accounts` (the personal
 * account directories `gh` routes to today) or `github-apps` (an installation token minted from the app's key, one hour, its own rate-limit
 * pool). ABSENT is `user-accounts` for every role, and so is a role left out, so a host that says nothing behaves as it always has. Refused by
 * field name: a role that is not one of the four (a typo would leave a role on the shared account while looking migrated), a `github-apps`
 * role without `appId` and `keyPath`, and a `user-accounts` role that names an app (a half-flipped declaration, which would be ignored).
 * @param host @param {string} source @returns {Readonly<GithubDeclaration>}
 */
function readGithub(host: Record<string, unknown>, source: string): Readonly<GithubDeclaration> {
  const roles: Record<GithubRole, Readonly<RoleIdentity>> = { scheduler: USER_ACCOUNTS, workers: USER_ACCOUNTS, managers: USER_ACCOUNTS, reviewer: USER_ACCOUNTS };
  if (Object.hasOwn(host, "github")) requiredObject(host.github, "github", source);
  const { value, at } = codeHostSetting(host, "identity", source);
  if (value !== undefined) {
    const identity = requiredObject(value, at, source);
    for (const key of Object.keys(identity)) roles[key as GithubRole] = readGithubRoleKey({ key, identity, at, source });
  }
  return Object.freeze({ identity: Object.freeze(roles) });
}

function readGithubRoleKey({ key, identity, at, source }: { key: string; identity: Record<string, unknown>; at: string; source: string; }): Readonly<RoleIdentity> {
  if (!(GITHUB_ROLES as readonly string[]).includes(key)) {
    throw new HostConfigRefusal(`${at}.${key}`, `it is not a role; the roles are ${GITHUB_ROLES.join(", ")}`, source);
  }
  return readRoleIdentity(requiredObject(identity[key], `${at}.${key}`, source), `${at}.${key}.`, source);
}

/** @param role @param {string} at @param {string} source @returns {Readonly<RoleIdentity>} */
function readRoleIdentity(role: Record<string, unknown>, at: string, source: string): Readonly<RoleIdentity> {
  const mode = requiredString(role, "mode", at, source);
  if (mode === "user-accounts") {
    for (const name of ["appId", "keyPath", "installationId", "slug"]) noteIgnoredAppField({ name, role, at, source });
    return USER_ACCOUNTS;
  }
  if (mode !== "github-apps") {
    throw new HostConfigRefusal(`${at}mode`, `it must be "user-accounts" or "github-apps", not ${JSON.stringify(mode)}`, source);
  }
  const keyPath = requiredPath(role, "keyPath", at, source);
  const installationId = Object.hasOwn(role, "installationId") ? githubId(role, "installationId", at, source) : undefined;
  const slug = Object.hasOwn(role, "slug") ? appSlug(role, at, source) : undefined;
  return Object.freeze({ mode, appId: githubId(role, "appId", at, source), keyPath, ...(installationId === undefined ? {} : { installationId }),
    ...(slug === undefined ? {} : { slug }) });
}

/**
 * OPTIONAL JEV TRIAGE (#4384): who, if anybody, reads a wake order's cause and says wake, digest or drop. Absent is `{ provider: "none" }` and so is `"none"`, and
 * both are today's behaviour exactly. A `jev` provider names the file its key is in (`keyPath`, a path and never the key) and the floor under which its answer
 * is ignored. Refused by key name, like `toolVersion`: `haiku` (not built; row B's), any other provider, a `minConfidence` outside 0..1, a `keyPath` that is not a path.
 * @param host @param {string} source @returns {Readonly<TriageDeclaration>}
 */
function readTriage(host: Record<string, unknown>, source: string): Readonly<TriageDeclaration> {
  if (!Object.hasOwn(host, "triage")) return NONE;
  const triage = requiredObject(host.triage, "triage", source);
  const provider = requiredString(triage, "provider", "triage.", source);
  if (provider === "haiku") {
    throw new HostConfigRefusal("triage.provider", "`haiku` is not built; the Haiku triage is row B's, if #4187 says it earns one", source);
  }
  if (!TRIAGE_PROVIDERS.includes(provider)) {
    throw new HostConfigRefusal("triage.provider", `it must be one of ${TRIAGE_PROVIDERS.join(", ")}, not ${JSON.stringify(provider)}`, source);
  }
  const keyPath = optionalPath(triage, "keyPath", "triage.", source);
  const minConfidence = readMinConfidence(triage, source);
  if (provider === "none") return NONE;
  if (keyPath === undefined) throw new HostConfigRefusal("triage.keyPath", "it is missing; a `jev` provider needs the file its key is in", source);
  return Object.freeze({ provider: "jev", keyPath, minConfidence });
}

/**
 * HOW THE GATE LEARNS OF CHANGES (#977, a11ign/a11ign#5043): `poll`, the default and today's behaviour, or `webhook`, which names the local receiver
 * GitHub's deliveries reach. ABSENT is `{ source: "poll" }`, and so is a block that names no `source`. Nothing reads this yet: it is the declaration
 * the later rows read. Refused by field name: a `source` that is neither, a `webhook` with no `receiver` (and a `poll` with one, which would be ignored),
 * a receiver whose `port` is not 1024-65535, whose `secretPath` is not an absolute path (the path only; the reader never opens it), or whose `tunnel`
 * is not `cloudflare` or `tailscale`, and a `reconcileMinutes` that is not a positive integer. No port, path or tunnel is ever defaulted.
 * @param host @param {string} source @returns {Readonly<EventsDeclaration>}
 */
function readEvents(host: Record<string, unknown>, source: string): Readonly<EventsDeclaration> {
  if (!Object.hasOwn(host, "events")) return POLL;
  const events = requiredObject(host.events, "events", source);
  const kind = Object.hasOwn(events, "source") ? requiredString(events, "source", "events.", source) : "poll";
  if (kind !== "poll" && kind !== "webhook") {
    throw new HostConfigRefusal("events.source", `it must be "poll" or "webhook", not ${JSON.stringify(kind)}`, source);
  }
  if (kind === "poll") return readPollEvents(events, source);
  return readWebhookEvents(events, source);
}

/**
 * The declaration of a `poll` host. A poll host that opens the funnel runs the receiver too, so the feed is proven BEFORE the gate reads it (a11ign/a11ign#5197). A receiver is read under any named `tunnel`, `none` included,
 * so the revert is the one word and not a second edit; under `poll` with no `tunnel` at all it would be ignored, and is refused as it was.
 * @param events the host's `events` block, already known to be an object
 * @param source where the block came from, for refusal messages
 */
function readPollEvents(events: Record<string, unknown>, source: string): Readonly<EventsDeclaration> {
  const reconcileMinutes = readReconcileMinutes(events, source);
  const tunnelFacts = readTunnelFacts(events, source);
  const funnel = tunnelFacts.tunnel === "tailscale-funnel";
  if (Object.hasOwn(events, "receiver") && !Object.hasOwn(events, "tunnel")) throw new HostConfigRefusal("events.receiver", "it names a receiver, and `source` is `poll` with no `tunnel`, so it would be ignored", source);
  const receiver = funnel || Object.hasOwn(events, "receiver") ? readDeclaredReceiver(events, source, "a `tailscale-funnel` tunnel needs the receiver it exposes") : undefined;
  if (reconcileMinutes === undefined && receiver === undefined && Object.keys(tunnelFacts).length === 0) return POLL;
  return Object.freeze({ source: "poll", ...(reconcileMinutes === undefined ? {} : { reconcileMinutes }), ...(receiver === undefined ? {} : { receiver }), ...tunnelFacts });
}

/**
 * The declaration of a `webhook` host, whose deliveries reach a receiver it names.
 * @param events the host's `events` block, already known to be an object
 * @param source where the block came from, for refusal messages
 */
function readWebhookEvents(events: Record<string, unknown>, source: string): Readonly<EventsDeclaration> {
  const reconcileMinutes = readReconcileMinutes(events, source);
  const tunnelFacts = readTunnelFacts(events, source);
  const receiver = readDeclaredReceiver(events, source, "a `webhook` source needs the receiver its deliveries reach");
  return Object.freeze({ source: "webhook", receiver, reconcileMinutes: reconcileMinutes ?? DEFAULT_RECONCILE_MINUTES, ...tunnelFacts });
}

/** @param events @param {string} source @param {string} why @returns {Readonly<EventsReceiver>} */
function readDeclaredReceiver(events: Record<string, unknown>, source: string, why: string): Readonly<EventsReceiver> {
  if (!Object.hasOwn(events, "receiver")) throw new HostConfigRefusal("events.receiver", `it is missing; ${why}`, source);
  return readReceiver(requiredObject(events.receiver, "events.receiver", source), source);
}

/**
 * THE TUNNEL'S FACTS (a11ign/a11ign#5197): `tunnel` (`tailscale-funnel` or `none`; absent is `none`, and is left absent so a host that names neither reads as it always did) and `publicUrl`, the
 * address GitHub posts to. Funnel serves ONE https port (443) at a path, so `publicUrl` must be `https://<host>/<path>`: no port, no query, a path whose characters a unit line carries.
 * A funnel with no `publicUrl` is refused (nothing names the path), and so is one whose receiver's own `tunnel` is not `tailscale` (two declarations of one tunnel that disagree).
 * `publicUrl` on a `none` host is read and unused, so the revert is the one word `none` and not a second edit.
 * @param events @param {string} source @returns {EventsTunnelFacts}
 */
function readTunnelFacts(events: Record<string, unknown>, source: string): EventsTunnelFacts {
  const facts: EventsTunnelFacts = {};
  if (Object.hasOwn(events, "tunnel")) {
    const tunnel = events.tunnel;
    if (!EVENTS_TUNNELS.includes(tunnel as EventsTunnel)) {
      throw new HostConfigRefusal("events.tunnel", `it must be "tailscale-funnel" or "none", not ${JSON.stringify(tunnel)}`, source);
    }
    facts.tunnel = tunnel as EventsTunnel;
  }
  if (Object.hasOwn(events, "publicUrl")) facts.publicUrl = readPublicUrl(events.publicUrl, source);
  if (facts.tunnel !== "tailscale-funnel") return facts;
  if (facts.publicUrl === undefined) throw new HostConfigRefusal("events.publicUrl", "it is missing; a `tailscale-funnel` tunnel serves the receiver at a path, and nothing else names it", source);
  const receiver = Object.hasOwn(events, "receiver") ? requiredObject(events.receiver, "events.receiver", source) : undefined;
  if (receiver !== undefined && receiver.tunnel !== "tailscale") {
    throw new HostConfigRefusal("events.receiver.tunnel", `it must be "tailscale" when \`events.tunnel\` is "tailscale-funnel", not ${JSON.stringify(receiver.tunnel)}`, source);
  }
  return facts;
}

/**
 * The directory `$A11IGN_SHADOW_STATE_DIR` names, or `undefined` when it is unset (today's behaviour, byte for byte). SET AND UNUSABLE REFUSES,
 * naming the path, and never falls back: a variable that leaked into the LIVE tick's environment would otherwise point the drain marker and the
 * reviewer state at somewhere else, and the tick would go on running as though nothing had moved. A directory counts as usable only when the
 * runner made it (`SHADOW_COPY_MARKER`), which is also what the runner demands before it empties one.
 */
function shadowStateDir(env: Record<string, string | undefined>) {
  const dir = env[SHADOW_STATE_DIR_ENV];
  if (dir === undefined) return undefined;
  if (!isAbsolute(dir)) throw new HostConfigRefusal(SHADOW_STATE_DIR_ENV, `it must be an absolute path, not ${JSON.stringify(dir)}`, "the environment");
  if (!existsSync(join(dir, SHADOW_COPY_MARKER))) {
    throw new HostConfigRefusal(SHADOW_STATE_DIR_ENV, `${dir} has no ${SHADOW_COPY_MARKER}, so the shadow-window runner did not make it; only a copy it made may stand in for the state directory`, "the environment");
  }
  return dir;
}

const PLACEHOLDER = /@@([A-Za-z0-9]+)@@/g;

/**
 * Fill a template. A placeholder the values do not carry is REFUSED, so a template that grew a new one before the reader did
 * fails here and never installs a unit that still says `@@checkout@@`.
 * @param text @param {Record<string, string>} values @param {string} [source]
 */
export function renderTemplate(text: string, values: Record<string, string>, source: string = "template") {
  return text.replace(PLACEHOLDER, (_whole, name) => {
    if (!Object.hasOwn(values, name)) throw new HostConfigRefusal(`@@${name}@@`, "is a placeholder no value fills", source);
    return values[name];
  });
}

