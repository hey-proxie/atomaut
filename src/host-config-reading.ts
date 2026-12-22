/**
 * Split out of `src/host-config.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: APP_SLUG, AppIdentity, CANARY_STATE_NAME, DEFAULT_RECONCILE_MINUTES, DEFAULT_TRIAGE_MIN_CONFIDENCE, EVENTS_TUNNELS, EVENT_QUEUE_ENTRY, EventsDeclaration, EventsReceiver, EventsTunnel, EventsTunnelFacts, GITHUB_ID, GITHUB_ROLES, GhDirectories, GithubDeclaration, GithubRole, HOST_CONFIG_ENV, HOST_DECLARATION_PATH, HostConfig, HostConfigRefusal, HostProject, LEGACY_CACHE_STATE_DIR, LONG_RUNNING_TEMPLATES, LeadsWorkspace, NOT_A_COMMAND, PUBLIC_URL_PATH, RoleIdentity, SHADOW_STATE_DIR_ENV, TEMPLATE_SUFFIX, TRIAGE_PROVIDERS, TriageDeclaration, UNDECLARED_STATE_DIR, UNIT_SAFE_PATH, UnitsDeclaration, appSlug, checkToolForm, codeHostSetting, describe, githubId, hostConfigPath, isObject, leadsWorkspacesText, legacyCacheEntryPath, noteIgnoredAppField, optionalPath, primarySettingsOf, readDeclaration, readMinConfidence, readPublicUrl, readReceiver, readReconcileMinutes, readToolVersion, renderedName, requiredList, requiredObject, requiredPath, requiredString, settingsOf, stateFilePath. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { HOME_CHECKOUT } from "./project-config.ts";
import { LATEST, isToolVersion } from "./lib/release-tag.ts";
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

/** The settings root of the primary project of `host`, or `undefined` when `primary` names none of its projects. */
export const primarySettingsOf = (host: Readonly<HostConfig>): string | undefined => {
  const primary = host.projects.find((project) => project.id === host.primary);
  return primary === undefined ? undefined : settingsOf(primary);
};

/** The root the settings of `project`, a host project, are read from: its declared `settings`, else its `checkout` (HEY-2). */
export const settingsOf = (project: Readonly<HostProject>): string => project.settings ?? project.checkout;

/**
 * `tool`, `stateDir` and `clones` are ABSENT (the key is not there, never `undefined`) on a host that has not moved to decision 3's installed form, and a11ign's `host.json` is exactly that host until #2623 cuts over.
 * `triage` is the one key that `parseHostConfig` ALWAYS sets (a hand-built `HostConfig` in a test may leave it out, hence the `?`), `{ provider: "none" }` when the declaration has none, because "no triage" is a value the
 * wake path reads and not a question it asks of the shape (a later row routes on it; this one routes nothing).
 */
export type HostConfig = { schema: number, home: string, binDir: string, primary: string, projects: HostProject[], gh: GhDirectories, tool?: string, toolVersion?: string, stateDir?: string, clones?: Readonly<Record<string, string>>, triage?: Readonly<TriageDeclaration>, events?: Readonly<EventsDeclaration>, github?: Readonly<GithubDeclaration> };

export type TriageDeclaration = { provider: "none" } | { provider: "jev", keyPath: string, minConfidence: number };

export type EventsReceiver = { port: number, secretPath: string, tunnel: "cloudflare" | "tailscale" };

/** How GitHub reaches the receiver (a11ign/a11ign#5197): `tailscale-funnel` serves its loopback port at `publicUrl`; `none` (the default, and an absent key) exposes nothing. */
export type EventsTunnel = "tailscale-funnel" | "none";

export const EVENTS_TUNNELS = Object.freeze(["tailscale-funnel", "none"] as const);

export type EventsTunnelFacts = { tunnel?: EventsTunnel, publicUrl?: string };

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
  /** @param field @param {string} why @param {string} source @param {{ cause?: unknown }} [options] */
  constructor(field: string, why: string, source: string, options?: { cause?: unknown; }) {
    super(`${source}: \`${field}\` ${why}`, options);
    this.name = "HostConfigRefusal";
    this.field = field;
    this.source = source;
  }
}

/** An app id or installation id as GitHub writes it: digits (an App ID, an installation ID) or the `Iv1.…` client id. */
const GITHUB_ID = /^[A-Za-z0-9._-]+$/;

/**
 * An app's slug: what `https://github.com/apps/<slug>` carries, and the login its writes are authored as is `<slug>[bot]`, which `plugins/github/wrapper/gh` answers
 * `gh api user` with. REFUSED when written WITH the `[bot]` suffix (it would be appended twice, and the wrapper would then name a login nobody has).
 */
const APP_SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;

/** The providers `triage.provider` may name. `haiku` is refused by name below, not folded into "unknown", so the refusal says where it went. */
export const TRIAGE_PROVIDERS: readonly string[] = Object.freeze(["jev", "none"]);

/** The confidence a `jev` provider needs before its label routes an order: the bar #4187 declared, used when `minConfidence` is left out. */
export const DEFAULT_TRIAGE_MIN_CONFIDENCE = 0.9;

/** The reconcile interval a `webhook` host gets when it names none: the one stated default. A `poll` host has no default and reads none. */
export const DEFAULT_RECONCILE_MINUTES = 20;

const PUBLIC_URL_PATH = /^\/[A-Za-z0-9_.~-]+(?:\/[A-Za-z0-9_.~-]+)*$/;

/** A path a unit line can carry as one argument: nothing systemd splits on, expands (`%`, `$`) or unquotes. */
export const UNIT_SAFE_PATH = /^[A-Za-z0-9_./@+:=,-]+$/;

/** @param from @param {string} name @param {string} at @param {string} source @returns {unknown[]} */
export function requiredList(from: Record<string, unknown>, name: string, at: string, source: string): unknown[] {
  const value = from[name];
  if (!Array.isArray(value)) {
    const why = Object.hasOwn(from, name) ? `it must be a list, not ${describe(value)}` : "it is missing";
    throw new HostConfigRefusal(`${at}${name}`, why, source);
  }
  return value;
}

/** @param entry @param {string} at @param {string} source @returns {Record<string, unknown>} */
export function requiredObject(entry: unknown, at: string, source: string): Record<string, unknown> {
  if (!isObject(entry)) throw new HostConfigRefusal(at, `it must be an object, not ${describe(entry)}`, source);
  return entry;
}

/**
 * Reads a declaration file and parses it. A file that cannot be read is REFUSED naming the path.
 * @param path @param {(path: string, encoding: "utf8") => string} read @param {(text: string, source: string) => T} parse
 * @returns
 */
export function readDeclaration<T>(path: string, read: (path: string, encoding: "utf8") => string, parse: (text: string, source: string) => T): T {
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
export const NOT_A_COMMAND = /[\n\r%$;\\"'`|&<>]/;

/**
 * The state directory of a host whose `host.json` declares no `stateDir`: the one the running unit has always used (#2799, child 5c of
 * #2623). It is the DOCUMENTED DEFAULT and the only spelling of it -- `stateFilePath` refuses without a `stateDir`, so the four readers
 * that predate it (the drain marker, the reviewer state, the shadow gate's live directory, the wake ledger) reach it through
 * `stateEntryPath`, which is the difference between "a host that says nothing keeps working" and "a host that says something is read".
 * It took the tool's name (`~/.cache/atomaut`); the `~/.cache/a11ign` it replaces is moved by the state-dir migration, so a host that
 * declares none keeps the state it had.
 */
export const UNDECLARED_STATE_DIR = ".cache/atomaut";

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

/** Where the receiver's queue is, under the host's state directory (agent-org#980). */
export const EVENT_QUEUE_ENTRY = "events/queue.jsonl";

/**
 * Where a process that does not resolve through `stateEntryPath` writes one state entry (HEY-213): `${HOME}/.cache/a11ign/<name>`, on every
 * host and whatever its `stateDir`. `name` is the entry and `home` defaults to `HOME`, then to the account's home, as in `stateEntryPath`.
 */
export function legacyCacheEntryPath(name: string, { home = process.env.HOME }: { home?: string | undefined; } = {}): string {
  return `${home ?? homedir()}/${LEGACY_CACHE_STATE_DIR}/${name}`;
}

/**
 * A code host setting, read through the provider blocks (A11-144): `tickets.providers.codeHost` first, then the top-level key it still stands for, which
 * the strict reader accepts for one release. A refusal the blocks raise is raised here under the same field, so it names the key the value came from.
 * @param host @param {"gh" | "identity"} name @param {string} source
 */
export function codeHostSetting(host: Record<string, unknown>, name: "gh" | "identity", source: string): Setting {
  // Only the code host's block is read, so a ticket setting this reader does not take cannot refuse a host file that machine runs without ticket mode.
  const tickets = isObject(host.tickets) ? host.tickets : {};
  const providers = isObject(tickets.providers) ? { codeHost: tickets.providers.codeHost } : undefined;
  try {
    return resolveProviders({ gh: host.gh, github: host.github, tickets: { providers } }).blocks.codeHost.settings[name] ?? { value: undefined, at: name };
  } catch (cause) {
    if (cause instanceof TicketSettingsRefusal) throw new HostConfigRefusal(cause.field, cause.reason, source);
    throw cause;
  }
}

/** @param value @returns {value is Record<string, unknown>} */
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export function noteIgnoredAppField({ name, role, at, source }: { name: string; role: Record<string, unknown>; at: string; source: string; }): void {
  if (Object.hasOwn(role, name)) throw new HostConfigRefusal(`${at}${name}`, "it names an app, and `mode` is `user-accounts`, so it would be ignored", source);
}

export function appSlug(from: Record<string, unknown>, at: string, source: string): string {
  const value = from.slug;
  if (typeof value !== "string" || !APP_SLUG.test(value)) {
    throw new HostConfigRefusal(`${at}slug`, `it must be the app's slug as it appears in https://github.com/apps/<slug>, without \`[bot]\`, not ${JSON.stringify(value)}`, source);
  }
  return value;
}

/** An id GitHub issued, written as a string or as the integer a hand-written file naturally holds; refused when it is neither. */
export function githubId(from: Record<string, unknown>, name: string, at: string, source: string): string {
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
 * @param from @param {string} name @param {string} at @param {string} source @returns {string | undefined}
 */
export function optionalPath(from: Record<string, unknown>, name: string, at: string, source: string): string | undefined {
  return Object.hasOwn(from, name) ? requiredPath(from, name, at, source) : undefined;
}

/** @param triage @param {string} source @returns {number} */
export function readMinConfidence(triage: Record<string, unknown>, source: string): number {
  if (!Object.hasOwn(triage, "minConfidence")) return DEFAULT_TRIAGE_MIN_CONFIDENCE;
  const value = triage.minConfidence;
  const confidenceRefused = typeof value !== "number" || !(value >= 0 && value <= 1);
  if (confidenceRefused) {
    throw new HostConfigRefusal("triage.minConfidence", `it must be a number from 0 to 1, not ${JSON.stringify(value)}`, source);
  }
  return value;
}

/** @param receiver @param {string} source @returns {Readonly<EventsReceiver>} */
export function readReceiver(receiver: Record<string, unknown>, source: string): Readonly<EventsReceiver> {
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
 * An ABSOLUTE path with no trailing slash, so `${path}/gh` is one spelling.
 * @param from @param {string} name @param {string} at @param {string} source
 */
export function requiredPath(from: Record<string, unknown>, name: string, at: string, source: string) {
  const value = requiredString(from, name, at, source);
  const badPath = !isAbsolute(value) || (value.length > 1 && value.endsWith("/"));
  if (badPath) {
    throw new HostConfigRefusal(`${at}${name}`, `it must be an absolute path with no trailing slash, not ${JSON.stringify(value)}`, source);
  }
  return value;
}

/** @param from @param {string} name @param {string} at @param {string} source */
export function requiredString(from: Record<string, unknown>, name: string, at: string, source: string) {
  const value = from[name];
  if (typeof value !== "string") {
    const why = Object.hasOwn(from, name) ? `it must be a string, not ${describe(value)}` : "it is missing";
    throw new HostConfigRefusal(`${at}${name}`, why, source);
  }
  return value;
}

export const describe = (value: unknown) => (value === null ? "null" : Array.isArray(value) ? "a list" : typeof value);

/** @param value @param {string} source @returns {string} */
export function readPublicUrl(value: unknown, source: string): string {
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

/** @param events @param {string} source @returns {number | undefined} */
export function readReconcileMinutes(events: Record<string, unknown>, source: string): number | undefined {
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
 * @param host @param {string | undefined} tool @param {string} source @returns {string}
 */
export function readToolVersion(host: Record<string, unknown>, tool: string | undefined, source: string): string {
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
 * @param tool @param {HostProject[]} projects @param {string} source
 */
export function checkToolForm(tool: string, projects: HostProject[], source: string) {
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
 * @param host @param {string} name a file name in the state directory, as `wake.ts` and `work-gate.ts` spell it
 */
export function stateFilePath(host: Pick<HostConfig, "stateDir">, name: string) {
  if (host.stateDir === undefined) throw new HostConfigRefusal("stateDir", "it is missing; the host declares no state directory", HOST_DECLARATION_PATH);
  return join(host.stateDir, name);
}

/** The canary state's file name in the state directory. `org-health.ts` re-exports it as `CANARY_STATE_FILE` (it imports this module, not the reverse). */
export const CANARY_STATE_NAME = "machinery-canary.json";

/**
 * The rendered name of a shipped unit template: `work-tick.service.in` under prefix `a11ign-` is `a11ign-work-tick.service`.
 * @param shipped @param {string} prefix
 */
export function renderedName(shipped: string, prefix: string) {
  return `${prefix}${shipped.slice(0, -TEMPLATE_SUFFIX.length)}`;
}

/**
 * The text `~/leads/workspaces.txt` holds, from `gh.leadsWorkspaces` -- BYTE-IDENTICAL to the file the tool used to ship, since
 * `host:check` compares bytes and a different rendering would report the live host DIVERGED the day this landed. Each header
 * line is a comment, and each workspace is a comment naming its role above its id on a line BY ITSELF.
 */
export function leadsWorkspacesText(host: HostConfig) {
  const header = host.gh.leadsHeader.map((line) => `# ${line}\n`).join("");
  const rows = host.gh.leadsWorkspaces.map(({ id, role }) => `# ${id} ${role}\n${id}\n`).join("");
  return header + rows;
}
