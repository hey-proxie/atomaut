// @ts-check
/**
 * It refuses a missing or bad value and never defaults one: a reader that answered a home directory when the file was absent would hide the missing file.
 * A leaf, like `project-config.ts`: it imports only `node:fs`, `node:os`, `node:path`, that module and the small helpers imported below.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { HOME_CHECKOUT, HOME_SETTINGS, PROJECT_DECLARATION_PATH, SUPPORTED_SCHEMA, TICKET_ONLY_CHECKOUT } from "./project-config.ts";
import { LATEST, isToolVersion } from "./lib/release-tag.ts";
import { testRunStateDir } from "./lib/test-run-state.ts";
import { resolveProviders, type Setting } from "./ticket-mode/providers.ts";
import { TicketSettingsRefusal } from "./ticket-mode/settings-refusal.ts";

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

export type LeadsWorkspace = { id: string, role: string };
export type GhDirectories = { workers: string, leads: string, leadsHeader: string[], leadsWorkspaces: LeadsWorkspace[] };
/**
 * `settings` is the root of the project's `.agent-org/` settings when it is kept apart from its `checkout` (HEY-2), and ABSENT (the key is not there) when it
 * is not, so a host that declares none parses as it always did; every reader takes `settings ?? checkout`.
 */
export type HostProject = { id: string, checkout: string, settings?: string };
/** The root the settings of `project`, a host project, are read from: its declared `settings`, else its `checkout` (HEY-2). */
export const settingsOf = (project: Readonly<HostProject>): string => project.settings ?? project.checkout;
/** The settings root of the primary project of `host`, or `undefined` when `primary` names none of its projects. */
export const primarySettingsOf = (host: Readonly<HostConfig>): string | undefined => {
  const primary = host.projects.find((project) => project.id === host.primary);
  return primary === undefined ? undefined : settingsOf(primary);
};
/**
 * `tool`, `stateDir` and `clones` are ABSENT (the key is not there, never `undefined`) on a host that has not moved to decision 3's installed form, and a11ign's `host.json` is exactly that host until #2623 cuts over.
 * `triage` is the one key that `parseHostConfig` ALWAYS sets (a hand-built `HostConfig` in a test may leave it out, hence the `?`), `{ provider: "none" }` when the declaration has none, because "no triage" is a value the
 * wake path reads and not a question it asks of the shape (a later row routes on it; this one routes nothing).
 */
export type HostConfig = { schema: number, home: string, binDir: string, primary: string, projects: HostProject[], gh: GhDirectories, tool?: string, toolVersion?: string, stateDir?: string, clones?: Readonly<Record<string, string>>, mode?: HostMode, servesTickets?: true, triage?: Readonly<TriageDeclaration>, events?: Readonly<EventsDeclaration>, github?: Readonly<GithubDeclaration> };
/** What a host serves (HEY-296): an org of standing sessions, or tickets only. `host-units/host-mode.ts` reads it where `mode` is absent. */
export type HostMode = "org" | "tickets";
export const HOST_MODES: readonly HostMode[] = Object.freeze(["org", "tickets"]);
export type TriageDeclaration = { provider: "none" } | { provider: "jev", keyPath: string, minConfidence: number };
export type EventsReceiver = { port: number, secretPath: string, tunnel: "cloudflare" | "tailscale" };
/** How GitHub reaches the receiver (a11ign/a11ign#5197): `tailscale-funnel` serves its loopback port at `publicUrl`; `none` (the default, and an absent key) exposes nothing. */
export type EventsTunnel = "tailscale-funnel" | "none";
export const EVENTS_TUNNELS = Object.freeze(["tailscale-funnel", "none"] as const);
type EventsTunnelFacts = { tunnel?: EventsTunnel, publicUrl?: string };
export type EventsDeclaration =
  | ({ source: "poll", reconcileMinutes?: number, receiver?: Readonly<EventsReceiver> } & EventsTunnelFacts)
  | ({ source: "webhook", receiver: Readonly<EventsReceiver>, reconcileMinutes: number } & EventsTunnelFacts);
export type UnitsDeclaration = { prefix: string, boardReportWorkflow: string, own: string[] };

/**
 * The four callers of `gh` that may each hold their own GitHub App: the gate and scripts, the engineer sessions, the decision-holders and the reviewer instances. The GitHub plugin holds the same list for
 * its minter (`plugins/github/app-token.ts`, a program that imports nothing of core), and `plugins/github/wrapper.test.ts` holds the two to one.
 */
export const GITHUB_ROLES = Object.freeze(["scheduler", "workers", "managers", "reviewer"] as const);
export type GithubRole = typeof GITHUB_ROLES[number];
/** What mints a token: the app, the file its private key is in (a path, never the key) and, when it has several, the installation to use. `slug` is the app's URL name: the login its writes carry is `<slug>[bot]`. */
export type AppIdentity = { appId: string, keyPath: string, installationId?: string, slug?: string };

/** How a role authenticates (#4900). `user-accounts` is today's behaviour and the default; `github-apps` names the app (`AppIdentity`). */
export type RoleIdentity = { mode: "user-accounts" } | ({ mode: "github-apps" } & AppIdentity);
export type GithubDeclaration = { identity: Readonly<Record<GithubRole, Readonly<RoleIdentity>>> };

/** A refusal that names the field, so a test can tell WHICH rule fired. */
export class HostConfigRefusal extends Error {
  field: string;
  source: string;
  /**
   * @param field the field the refusal names
   * @param why what is wrong with it
   * @param source the file the value came from
   * @param options the refusal's options
   * @param options.cause the error this refusal wraps, if any
   */
  constructor(field: string, why: string, source: string, options?: { cause?: unknown; }) {
    super(`${source}: \`${field}\` ${why}`, options);
    this.name = "HostConfigRefusal";
    this.field = field;
    this.source = source;
  }
}

/** @param value @returns {value is Record<string, unknown>} */
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const describe = (value: unknown) => (value === null ? "null" : Array.isArray(value) ? "a list" : typeof value);

const USER_ACCOUNTS: Readonly<RoleIdentity> = Object.freeze({ mode: "user-accounts" });
/** An app id or installation id as GitHub writes it: digits (an App ID, an installation ID) or the `Iv1.…` client id. */
const GITHUB_ID = /^[A-Za-z0-9._-]+$/;

/**
 * An app's slug: what `https://github.com/apps/<slug>` carries, and the login its writes are authored as is `<slug>[bot]`, which `plugins/github/wrapper/gh` answers
 * `gh api user` with. REFUSED when written WITH the `[bot]` suffix (it would be appended twice, and the wrapper would then name a login nobody has).
 */
const APP_SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;

/**
 * The identity a role authenticates as on this host. A hand-built `HostConfig` that leaves `github` out is a host with no apps.
 * @param host the host whose declaration names the roles
 * @param role the role whose identity is wanted
 */
export function roleIdentity(host: HostConfig, role: GithubRole): Readonly<RoleIdentity> {
  return host.github?.identity[role] ?? USER_ACCOUNTS;
}

const NONE: Readonly<TriageDeclaration> = Object.freeze({ provider: "none" });

/** The providers `triage.provider` may name. `haiku` is refused by name below, not folded into "unknown", so the refusal says where it went. */
const TRIAGE_PROVIDERS: readonly string[] = Object.freeze(["jev", "none"]);
/** The confidence a `jev` provider needs before its label routes an order: the bar #4187 declared, used when `minConfidence` is left out. */
export const DEFAULT_TRIAGE_MIN_CONFIDENCE = 0.9;

const POLL: Readonly<EventsDeclaration> = Object.freeze({ source: "poll" });
/** The reconcile interval a `webhook` host gets when it names none: the one stated default. A `poll` host has no default and reads none. */
export const DEFAULT_RECONCILE_MINUTES = 20;

const PUBLIC_URL_PATH = /^\/[A-Za-z0-9_.~-]+(?:\/[A-Za-z0-9_.~-]+)*$/;

/** A path a unit line can carry as one argument: nothing systemd splits on, expands (`%`, `$`) or unquotes. */
const UNIT_SAFE_PATH = /^[A-Za-z0-9_./@+:=,-]+$/;

let homeHost: Readonly<HostConfig> | undefined;

/**
 * @param root the project's settings root
 * @param read the function that reads the declaration's text
 */
export function readUnitsDeclaration(root: string = HOME_SETTINGS, read: (path: string, encoding: "utf8") => string = readFileSync): Readonly<UnitsDeclaration> {
  return readDeclaration(join(root, PROJECT_DECLARATION_PATH), read, parseUnitsDeclaration);
}

/**
 * The `units` block of a project's declaration: the prefix its unit names carry, the workflow the tool's board-report unit
 * dispatches, and `own` -- the unit files the PROJECT keeps in `.agent-org/units/` (decision 9's partition). Read HERE and not in `project-config.ts` because this is the only reader of these two fields, and that module is
 * imported by 31 files that need neither.
 * @param text the declaration's JSON text
 * @param source where the text came from, for refusals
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
 * @param from the object that holds the field
 * @param name the field to read
 * @param at the path to the object, for refusals
 * @param source the file the value came from
 * @returns the list, as the raw values
 */
function requiredList(from: Record<string, unknown>, name: string, at: string, source: string): unknown[] {
  const value = from[name];
  if (!Array.isArray(value)) {
    const why = Object.hasOwn(from, name) ? `it must be a list, not ${describe(value)}` : "it is missing";
    throw new HostConfigRefusal(`${at}${name}`, why, source);
  }
  return value;
}

/**
 * @param from the object that holds the field
 * @param name the field to read
 * @param at the path to the object, for refusals
 * @param source the file the value came from
 */
function requiredString(from: Record<string, unknown>, name: string, at: string, source: string) {
  const value = from[name];
  if (typeof value !== "string") {
    const why = Object.hasOwn(from, name) ? `it must be a string, not ${describe(value)}` : "it is missing";
    throw new HostConfigRefusal(`${at}${name}`, why, source);
  }
  return value;
}

/**
 * @param entry the value that must be an object
 * @param at the path to the value, for refusals
 * @param source the file the value came from
 * @returns the object
 */
function requiredObject(entry: unknown, at: string, source: string): Record<string, unknown> {
  if (!isObject(entry)) throw new HostConfigRefusal(at, `it must be an object, not ${describe(entry)}`, source);
  return entry;
}

/**
 * Reads a declaration file and parses it. A file that cannot be read is REFUSED naming the path.
 * @param path the declaration's file path
 * @param read the function that reads the file's text
 * @param parse the function that turns the text into the declaration
 */
function readDeclaration<T>(path: string, read: (path: string, encoding: "utf8") => string, parse: (text: string, source: string) => T): T {
  let text: string;
  try {
    text = read(path, "utf8");
  } catch (cause) {
    throw new HostConfigRefusal("(file)", "the declaration cannot be read", path, { cause });
  }
  return parse(text, path);
}

/**
 * A `beforeTick` is what systemd will run as one `ExecStartPre=` argument vector, so it is a COMMAND and not a shell line: the characters
 * systemd itself reinterprets (`%` specifiers, `$` expansion, `;` command separators, `\` and quotes) and the ones that only a shell
 * would honour (`|&<>` and a backtick) are REFUSED, because a line that looks like a pipeline and runs as arguments to its first word is
 * a defect that fails silently at 2 a.m.
 */
const NOT_A_COMMAND = /[\n\r%$;\\"'`|&<>]/;

/**
 * @param settings the project's settings root
 * @param read the function that reads the file's text
 */
export function readBeforeTick(settings: string, read: (path: string, encoding: "utf8") => string = readFileSync): string | null {
  return readDeclaration(join(settings, PROJECT_DECLARATION_PATH), read, parseBeforeTick);
}

/**
 * The command a project asks the host to run before each tick, from its declaration -- `pnpm run primary:update` for a11ign, so its
 * primary keeps moving now the tool no longer lives in it (ADR 0040, decision 3). ABSENT reads as `null` (a project may need none),
 * and a present value that is not a command is refused naming the field. PURE: the text is handed in.
 * @param text the declaration's JSON text
 * @param source where the text came from, for refusals
 * @returns the command, or null when the declaration has none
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
 * Where state lands when it is written by a process that does not resolve through `stateEntryPath`, whatever the host declares (HEY-213).
 * Today that is the lab's `run-job.yml`, which writes `${HOME}/.cache/a11ign/lab-jobs` itself. A reader of such state reads this path as
 * well as the routed one, through `legacyCacheEntryPath`, until the writer asks the tool where to write.
 */
const LEGACY_CACHE_STATE_DIR = ".cache/a11ign";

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
 * @param name the entry's name, or "" for the directory itself
 * @param where the host, home and environment the entry is looked up in
 * @param where.host the host whose `stateDir` is used, else the declared host
 * @param where.home the home directory, `HOME` by default
 * @param where.env the environment, `process.env` by default
 */
export function stateEntryPath(name: string, { host, home = process.env.HOME, env = process.env }: { host?: Pick<HostConfig, "stateDir">; home?: string | undefined; env?: Record<string, string | undefined>; } = {}) {
  const copy = shadowStateDir(env);
  if (copy !== undefined) return name === "" ? copy : join(copy, name);
  const declared = host ?? declaredHomeHost();
  if (declared?.stateDir !== undefined) return name === "" ? declared.stateDir : stateFilePath(declared, name);
  const directory = testRunStateDir(home, env) ?? `${home ?? homedir()}/${UNDECLARED_STATE_DIR}`;
  return name === "" ? directory : `${directory}/${name}`;
}

/**
 * Where a process that does not resolve through `stateEntryPath` writes one state entry (HEY-213): `${HOME}/.cache/a11ign/<name>`, on every
 * host and whatever its `stateDir`. `name` is the entry and `home` defaults to `HOME`, then to the account's home, as in `stateEntryPath`.
 */
export function legacyCacheEntryPath(name: string, { home = process.env.HOME }: { home?: string | undefined; } = {}): string {
  return `${home ?? homedir()}/${LEGACY_CACHE_STATE_DIR}/${name}`;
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
 * @param path where the declaration is, `$ATOMAUT_HOST` or the checkout's file
 * @param read the function that reads the file's text
 */
export function readHostConfig(path: string = hostConfigPath(), read: (path: string, encoding: "utf8") => string = readFileSync): Readonly<HostConfig> {
  return readDeclaration(path, read, parseHostConfig);
}

/**
 * Parse the host's declaration. PURE: no file is read, so a test drives every refusal with a string.
 * @param text the declaration's JSON text
 * @param source what to call it in a refusal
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
    ...readMode(host, source),
    ...(isObject(host.tickets) ? { servesTickets: true as const } : {}),
    triage: readTriage(host, source),
    events: readEvents(host, source),
    github: readGithub(host, source),
  });
}

/** The `mode` that `host`, the file read from `source`, declares, or no key at all, so a host that declares none parses as it did. */
function readMode(host: Record<string, unknown>, source: string): { mode?: HostMode } {
  if (host.mode === undefined) return {};
  if (!HOST_MODES.includes(host.mode as HostMode)) {
    throw new HostConfigRefusal("mode", `${JSON.stringify(host.mode)} is not one of ${HOST_MODES.map((mode) => `"${mode}"`).join(", ")}`, source);
  }
  return { mode: host.mode as HostMode };
}

/**
 * An ABSOLUTE path with no trailing slash, so `${path}/gh` is one spelling.
 * @param from the object that holds the path
 * @param name the field that holds it
 * @param at the path to the object, for refusals
 * @param source the file the value came from
 */
function requiredPath(from: Record<string, unknown>, name: string, at: string, source: string) {
  const value = requiredString(from, name, at, source);
  const badPath = !isAbsolute(value) || (value.length > 1 && value.endsWith("/"));
  if (badPath) {
    throw new HostConfigRefusal(`${at}${name}`, `it must be an absolute path with no trailing slash, not ${JSON.stringify(value)}`, source);
  }
  return value;
}

/**
 * `clones` (#2969, read here by #2991 so `host.json` has one reader): where the clone of each KEYED code repository lives, by key. A
 * clone is a machine fact no repository can know, and it is not a `projects` entry. ABSENT is a host with no keyed repository; a
 * declared one is refused like any path, so a relative clone never reaches a `git -C`.
 * @param host the declaration's parsed object
 * @param source the file the value came from
 * @returns the clone of each key, or undefined when there is none
 */
function readClones(host: Record<string, unknown>, source: string): Readonly<Record<string, string>> | undefined {
  if (!Object.hasOwn(host, "clones")) return undefined;
  const clones = requiredObject(host.clones, "clones", source);
  return Object.freeze(Object.fromEntries(Object.keys(clones).map((key) => [key, requiredPath(clones, key, "clones.", source)])));
}

/**
 * @param host the declaration's parsed object
 * @param source the file the value came from
 * @returns the code host's directories
 */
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

/**
 * A code host setting, read through the provider blocks (A11-144): `tickets.providers.codeHost` first, then the top-level key it still stands for, which
 * the strict reader accepts for one release. A refusal the blocks raise is raised here under the same field, so it names the key the value came from.
 * Only the code host's block is read, so a ticket setting this reader does not take cannot refuse a host file that machine runs without ticket mode.
 * @param host the declaration's parsed object
 * @param name the setting to read, `gh` or `identity`
 * @param source the file the value came from
 */
function codeHostSetting(host: Record<string, unknown>, name: "gh" | "identity", source: string): Setting {
  const tickets = isObject(host.tickets) ? host.tickets : {};
  const providers = isObject(tickets.providers) ? { codeHost: tickets.providers.codeHost } : undefined;
  try {
    return resolveProviders({ gh: host.gh, github: host.github, tickets: { providers } }).blocks.codeHost.settings[name] ?? { value: undefined, at: name };
  } catch (cause) {
    if (cause instanceof TicketSettingsRefusal) throw new HostConfigRefusal(cause.field, cause.reason, source);
    throw cause;
  }
}

/**
 * @param host the declaration's parsed object
 * @param source the file the value came from
 * @returns the declared projects
 */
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
 * @param host the declaration's parsed object
 * @param source the file the value came from
 * @returns the identity of each role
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

/**
 * @param role the role's declaration
 * @param at the path to the role, for refusals
 * @param source the file the value came from
 * @returns the identity the role authenticates as
 */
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

function noteIgnoredAppField({ name, role, at, source }: { name: string; role: Record<string, unknown>; at: string; source: string; }): void {
  if (Object.hasOwn(role, name)) throw new HostConfigRefusal(`${at}${name}`, "it names an app, and `mode` is `user-accounts`, so it would be ignored", source);
}

function appSlug(from: Record<string, unknown>, at: string, source: string): string {
  const value = from.slug;
  if (typeof value !== "string" || !APP_SLUG.test(value)) {
    throw new HostConfigRefusal(`${at}slug`, `it must be the app's slug as it appears in https://github.com/apps/<slug>, without \`[bot]\`, not ${JSON.stringify(value)}`, source);
  }
  return value;
}

/**
 * An id GitHub issued, written as a string or as the integer a hand-written file naturally holds; refused when it is neither.
 * @param from the object that holds the id
 * @param name the field that holds it
 * @param at the path to the object, for refusals
 * @param source the file the value came from
 */
function githubId(from: Record<string, unknown>, name: string, at: string, source: string): string {
  const value = from[name];
  const text = typeof value === "number" && Number.isInteger(value) && value > 0 ? String(value) : value;
  if (typeof text !== "string" || !GITHUB_ID.test(text)) {
    const why = Object.hasOwn(from, name) ? `it must be the id GitHub issued (digits, or an \`Iv1.\` client id), not ${JSON.stringify(value)}` : "it is missing";
    throw new HostConfigRefusal(`${at}${name}`, why, source);
  }
  return text;
}

/**
 * A path that MAY be absent, and is refused like a required one when it is there: `null` or `""` is a mistake, not "absent".
 * @param from the object that may hold the path
 * @param name the field that may hold it
 * @param at the path to the object, for refusals
 * @param source the file the value came from
 * @returns the path, or undefined when it is absent
 */
function optionalPath(from: Record<string, unknown>, name: string, at: string, source: string): string | undefined {
  return Object.hasOwn(from, name) ? requiredPath(from, name, at, source) : undefined;
}

/**
 * OPTIONAL JEV TRIAGE (#4384): who, if anybody, reads a wake order's cause and says wake, digest or drop. Absent is `{ provider: "none" }` and so is `"none"`, and
 * both are today's behaviour exactly. A `jev` provider names the file its key is in (`keyPath`, a path and never the key) and the floor under which its answer
 * is ignored. Refused by key name, like `toolVersion`: `haiku` (not built; row B's), any other provider, a `minConfidence` outside 0..1, a `keyPath` that is not a path.
 * @param host the declaration's parsed object
 * @param source the file the value came from
 * @returns the triage declaration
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
 * @param triage the `triage` block
 * @param source the file the value came from
 * @returns the confidence, from 0 to 1
 */
function readMinConfidence(triage: Record<string, unknown>, source: string): number {
  if (!Object.hasOwn(triage, "minConfidence")) return DEFAULT_TRIAGE_MIN_CONFIDENCE;
  const value = triage.minConfidence;
  const confidenceRefused = typeof value !== "number" || !(value >= 0 && value <= 1);
  if (confidenceRefused) {
    throw new HostConfigRefusal("triage.minConfidence", `it must be a number from 0 to 1, not ${JSON.stringify(value)}`, source);
  }
  return value;
}

/**
 * HOW THE GATE LEARNS OF CHANGES (#977, a11ign/a11ign#5043): `poll`, the default and today's behaviour, or `webhook`, which names the local receiver
 * GitHub's deliveries reach. ABSENT is `{ source: "poll" }`, and so is a block that names no `source`. Nothing reads this yet: it is the declaration
 * the later rows read. Refused by field name: a `source` that is neither, a `webhook` with no `receiver` (and a `poll` with one, which would be ignored),
 * a receiver whose `port` is not 1024-65535, whose `secretPath` is not an absolute path (the path only; the reader never opens it), or whose `tunnel`
 * is not `cloudflare` or `tailscale`, and a `reconcileMinutes` that is not a positive integer. No port, path or tunnel is ever defaulted.
 * @param host @param {string} source @returns {Readonly<EventsDeclaration>}
 */
export function readEvents(host: Record<string, unknown>, source: string): Readonly<EventsDeclaration> {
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

/**
 * @param events the host's `events` block
 * @param source the file the value came from
 * @param why what the receiver is needed for, for refusals
 * @returns the receiver
 */
function readDeclaredReceiver(events: Record<string, unknown>, source: string, why: string): Readonly<EventsReceiver> {
  if (!Object.hasOwn(events, "receiver")) throw new HostConfigRefusal("events.receiver", `it is missing; ${why}`, source);
  return readReceiver(requiredObject(events.receiver, "events.receiver", source), source);
}

/**
 * @param receiver the `events.receiver` block
 * @param source the file the value came from
 * @returns the receiver
 */
function readReceiver(receiver: Record<string, unknown>, source: string): Readonly<EventsReceiver> {
  const port = receiver.port;
  const isInvalidPort = typeof port !== "number" || !Number.isInteger(port) || port < 1024 || port > 65535;
  if (isInvalidPort) {
    const why = Object.hasOwn(receiver, "port") ? `it must be an integer from 1024 to 65535, not ${JSON.stringify(port)}` : "it is missing";
    throw new HostConfigRefusal("events.receiver.port", why, source);
  }
  const secretPath = requiredPath(receiver, "secretPath", "events.receiver.", source);
  const tunnel = requiredString(receiver, "tunnel", "events.receiver.", source);
  if (tunnel !== "cloudflare" && tunnel !== "tailscale") {
    throw new HostConfigRefusal("events.receiver.tunnel", `it must be "cloudflare" or "tailscale", not ${JSON.stringify(tunnel)}`, source);
  }
  return Object.freeze({ port, secretPath, tunnel });
}

/**
 * THE TUNNEL'S FACTS (a11ign/a11ign#5197): `tunnel` (`tailscale-funnel` or `none`; absent is `none`, and is left absent so a host that names neither reads as it always did) and `publicUrl`, the
 * address GitHub posts to. Funnel serves ONE https port (443) at a path, so `publicUrl` must be `https://<host>/<path>`: no port, no query, a path whose characters a unit line carries.
 * A funnel with no `publicUrl` is refused (nothing names the path), and so is one whose receiver's own `tunnel` is not `tailscale` (two declarations of one tunnel that disagree).
 * `publicUrl` on a `none` host is read and unused, so the revert is the one word `none` and not a second edit.
 * @param events the host's `events` block
 * @param source the file the value came from
 * @returns the tunnel facts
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
 * @param value the `publicUrl` as written
 * @param source the file the value came from
 * @returns the release the checkout follows
 */
function readPublicUrl(value: unknown, source: string): string {
  const refuse = (why: string) => new HostConfigRefusal("events.publicUrl", `${why}, not ${JSON.stringify(value)}`, source);
  if (typeof value !== "string") throw refuse("it must be a string `https://<host>/<path>`");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw refuse("it must be a URL `https://<host>/<path>`");
  }
  const isNonPublicUrl = url.protocol !== "https:" || url.port !== "" || url.search !== "" || url.hash !== "" || url.username !== "" || !PUBLIC_URL_PATH.test(url.pathname) || value !== url.href;
  if (isNonPublicUrl) {
    throw refuse("it must be exactly `https://<host>/<path>` with no port, query, credentials or trailing slash");
  }
  return value;
}

/**
 * @param events the host's `events` block
 * @param source the file the value came from
 * @returns the whole minutes, or undefined when none is declared
 */
function readReconcileMinutes(events: Record<string, unknown>, source: string): number | undefined {
  if (!Object.hasOwn(events, "reconcileMinutes")) return undefined;
  const value = events.reconcileMinutes;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new HostConfigRefusal("events.reconcileMinutes", `it must be a positive whole number of minutes, not ${JSON.stringify(value)}`, source);
  }
  return value;
}

/**
 * WHICH RELEASE THE TOOL'S CHECKOUT FOLLOWS (#3443): `"latest"` (the newest release tag, and the default) or one `vX.Y.Z`, which pins the host there -- the whole
 * of a rollback. Anything else is REFUSED by name, a branch (`main`) and a bare `0.7.8` and `""` included, because `update-tool` would otherwise have to decide what
 * they meant. Named without a `tool` it is refused too: there is no checkout for it to pin, so it would be a pin that quietly pinned nothing.
 * @param host the declaration's parsed object
 * @param tool the tool's path, when the host names one
 * @param source the file the value came from
 * @returns the URL as written
 */
function readToolVersion(host: Record<string, unknown>, tool: string | undefined, source: string): string {
  if (!Object.hasOwn(host, "toolVersion")) return LATEST;
  if (tool === undefined) throw new HostConfigRefusal("toolVersion", "it pins the tool's checkout, and this host names no `tool`", source);
  if (!isToolVersion(host.toolVersion)) {
    throw new HostConfigRefusal("toolVersion", `it must be "${LATEST}" or a release tag like "v0.7.8", not ${JSON.stringify(host.toolVersion)}`, source);
  }
  return (host.toolVersion as string);
}

/**
 * WHAT DECISION 3'S INSTALLED FORM NEEDS OF THE PATHS, checked at the declaration and before any unit is rendered. The tool is "never
 * run from inside a product checkout": a `tool` that is a project's checkout, or under one, would have `update-tool` detach that
 * checkout at the tool's `main`, the one thing "never touches a project's checkout" forbids. And the tool's path and every checkout
 * are written into `WorkingDirectory=` and `ExecStartPre=` lines, where a space or a `%` would change what runs.
 * @param tool the tool's path
 * @param projects the projects the host serves
 * @param source the file the value came from
 */
function checkToolForm(tool: string, projects: HostProject[], source: string) {
  if (!UNIT_SAFE_PATH.test(tool)) throw new HostConfigRefusal("tool", `it is written into unit lines, so it may not hold a space or a systemd specifier, not ${JSON.stringify(tool)}`, source);
  projects.forEach(({ id, checkout, settings }, index) => {
    if (!UNIT_SAFE_PATH.test(checkout)) throw new HostConfigRefusal(`projects[${index}].checkout`, `it is written into a unit line once \`tool\` is set, so it may not hold a space or a systemd specifier, not ${JSON.stringify(checkout)}`, source);
    if (settings !== undefined && !UNIT_SAFE_PATH.test(settings)) throw new HostConfigRefusal(`projects[${index}].settings`, `it is written into a unit line once \`tool\` is set, so it may not hold a space or a systemd specifier, not ${JSON.stringify(settings)}`, source);
    if (tool === checkout || tool.startsWith(`${checkout}/`)) {
      throw new HostConfigRefusal("tool", `it is inside the checkout of project \`${id}\` (${checkout}); the tool is installed beside the projects it serves, never in one`, source);
    }
  });
}

/**
 * Where the host's declaration is: `$ATOMAUT_HOST`, else the file in the checkout this tool runs from.
 * @param [where]
 * @param where.env the Record
 * @param where.root the string
 */
export function hostConfigPath({ env = process.env, root = HOME_CHECKOUT }: { env?: Record<string, string | undefined>; root?: string; } = {}) {
  const declared = env[HOST_CONFIG_ENV];
  return declared !== undefined && declared !== "" ? declared : join(root, HOST_DECLARATION_PATH);
}

/**
 * Where one of the org's state entries lives on THIS host: under `host.json`'s `stateDir`. REFUSED when the host declares none, and
 * never answered with the default `~/.cache/atomaut` -- the directory a host uses is a value of its `host.json`, not a fact of the tool.
 * @param host the host whose `stateDir` holds the file
 * @param name a file name in the state directory, as `wake.ts` and `work-gate.ts` spell it
 */
export function stateFilePath(host: Pick<HostConfig, "stateDir">, name: string) {
  if (host.stateDir === undefined) throw new HostConfigRefusal("stateDir", "it is missing; the host declares no state directory", HOST_DECLARATION_PATH);
  return join(host.stateDir, name);
}

/**
 * The directory `$A11IGN_SHADOW_STATE_DIR` names, or `undefined` when it is unset (today's behaviour, byte for byte). SET AND UNUSABLE REFUSES,
 * naming the path, and never falls back: a variable that leaked into the LIVE tick's environment would otherwise point the drain marker and the
 * reviewer state at somewhere else, and the tick would go on running as though nothing had moved. A directory counts as usable only when the
 * runner made it (`SHADOW_COPY_MARKER`), which is also what the runner demands before it empties one.
 * @param env the environment the directory is read from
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
  return text.replace(PLACEHOLDER, (_whole, name) => {
    if (!Object.hasOwn(values, name)) throw new HostConfigRefusal(`@@${name}@@`, "is a placeholder no value fills", source);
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
