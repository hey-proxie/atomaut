import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { folderOf, settingsRootOf } from "../lib/settings-root.ts";
import type { DeclaredFolders } from "../lib/settings-root.types.ts";
import { hasTicketOnlyShape, TICKET_ONLY_CHECKOUT } from "../ticket-mode/settings/ticket-only-shape.ts";

export { TICKET_ONLY_CHECKOUT };
import { blockSettings, defaultCatalog, pluginNamed, pluginsOfConcern } from "../plugins/registry.ts";

/**
 * This module is a leaf: it imports nothing from the tool, so it states its own refusal and its own read rather than using `ProjectDeclarationRefusal`.
 * The key's paths are references, read by `secret.ts` and never here, and `milestones` is a path inside the project; `announcementsFile` is optional.
 */
export const PROJECT_FILE = ".agent-org/project.json";
/** Where a secret reference may point, relative to the home directory. */
export const SECRET_DIRECTORY = ".config/agent-org";
/** The providers a configuration may name: the messaging plugins the registry holds that run on a host (a fake runs none), read from the catalog (A11-162). */
export const knownProviders = (): readonly string[] => pluginsOfConcern(defaultCatalog(), "messaging").filter(({ where }) => where !== "fake").map(({ name }) => name);
/** The field defaults of a summary that is DECLARED. It is not what an absent `summary` key means: that is no summary at all. */
export const DEFAULT_SUMMARY = Object.freeze({ at: "08:00", timezone: "Europe/London" });

/**
 * Core's own keys are these two and `CORE_MESSAGING_SETTINGS`. A PROVIDER BRINGS ITS OWN KEYS (HEY-70): beside core's, `messaging` takes what the named plugin's manifest declares and nothing else.
 * `tokenFile` and `chairmanFile` are required of a provider that declares them and `null` for one that does not (a voice keeps no secret). Its other keys reach it unread.
 */
const CORE_KEYS = ["provider", "enabled"];
/** Core's settings, beside the two keys that name the provider and switch it: they stay when `atomaut plugin` changes the provider. */
export const CORE_MESSAGING_SETTINGS: readonly string[] = ["summary", "milestones", "liveDelivery"];
/** The provider settings core reads itself, as confined paths. */
const FILE_KEYS = ["tokenFile", "chairmanFile", "announcementsFile"];
/** The recipients `liveDelivery` may name. `ceo`, the fallback, is never typed into mid-turn. */
const LIVE_RECIPIENTS: readonly string[] = ["liaison"];
const ALLOWED_SUMMARY_KEYS = new Set(["at", "timezone"]);
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A configuration that is present and wrong. `field` is a dotted path (`messaging.summary.at`, or `tickets.messaging.summary.at` on a ticket-only host) and `source` names the file read. */
export class MessagingConfigRefusal extends Error {
  field: string;

  constructor(field: string, reason: string, { source = PROJECT_FILE, options = {} }: { source?: string; options?: { cause?: unknown; } } = {}) {
    super(`${source}: ${field}: ${reason}`, options);
    this.name = "MessagingConfigRefusal";
    this.field = field;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * `{ enabled: false }` carries no provider, path or timezone, so a caller that forgot to check `enabled` has nothing to send through or read.
 */
export type MessagingOff = { enabled: false };
export type MessagingOn = {
  enabled: true; provider: string; tokenFile: string | null; chairmanFile: string | null; announcementsFile: string | null; summary: { at: string; timezone: string } | null; milestones: string | null;
  liveDelivery: readonly string[];
  /** The provider's own keys as the file holds them, for the plugin to read and refuse. */
  plugin: Readonly<Record<string, unknown>>;
};

/** Where the `messaging` key is read: the file a refusal names (`source`) and the dotted path of the key in it (`key`). */
type Place = Readonly<{ source: string; key: string }>;

/** The name of the key in the object that holds it (a project's declaration, or the host file's `tickets` block). */
const KEY_NAME = "messaging";
/** The path of a ticket-only host's messaging key in its host file, which a refusal names. */
export const TICKET_HOST_KEY = "tickets.messaging";
/** What a ticket-only host is told where messaging is set, and what writes it. */
export const TICKET_HOST_SETS_MESSAGING = "A ticket-only host sets messaging in its host file's tickets.messaging; `atomaut plugin install voice` writes it";

/** Why a command that posts a reading on a tracker epic stops on a ticket-only host. */
export const TICKET_HOST_NO_TRACKER_TO_POST = `this is a ticket-only host: it has no tracker to post the reading on, and its messaging is in ${TICKET_HOST_KEY} of its host file`;

/** The refusal of `field` of the key at `place` for `reason`; `field` is the path below the key (empty for the key itself). */
const refusalAt = (place: Place, field: string, reason: string): MessagingConfigRefusal =>
  new MessagingConfigRefusal(field === "" ? place.key : `${place.key}.${field}`, reason, { source: place.source });

/**
 * THE ONE CHOICE OF WHERE THIS HOST HOLDS ITS MESSAGING (HEY-104), for the commands that run on a host and read what it set: `messaging:listen` and `chairman:reply`.
 * A ticket-only host (its `root` is the blank {@link TICKET_ONLY_CHECKOUT}) has no project, so it reads `tickets.messaging` of the host file at `hostPath`; any other reads its project's
 * `messaging` key. An absent key is off in both places. `home` anchors the secret directory.
 * `hostPath` is a parameter and not read here, because this module is a leaf: the caller says which host file it means (`listen.ts` through `hostFilePath`, `reply-cli.ts` through `$ATOMAUT_HOST`).
 */
export function hostMessagingConfig({ root, hostPath, home }: { root: string; hostPath: string; home?: string; }): MessagingOff | MessagingOn {
  return root === TICKET_ONLY_CHECKOUT ? readTicketHostMessagingConfig(hostPath, { home }) : readMessagingConfig(root, { home });
}

/**
 * The root a command that runs from any directory reads its messaging under: the blank {@link TICKET_ONLY_CHECKOUT} when `hostPath` names a ticket-only host's file,
 * else `cwd`. The shape of the file decides, as it does for `HOME_CHECKOUT`. An unset, unreadable or unparseable file is not a ticket host's, so a project's own refusals apply as before.
 * `read` reads the file.
 */
export function messagingRootOf({ cwd, hostPath, read = readFileSync }: { cwd: string; hostPath: string | undefined; read?: typeof readFileSync; }): string {
  return isTicketOnlyHostFile(hostPath, read) ? TICKET_ONLY_CHECKOUT : cwd;
}

/** Where a command reads its messaging: the `root` (blank on a ticket-only host), the host file `hostPath` it was decided against, and whether that host is `ticketOnly`. */
export type MessagingSite = Readonly<{ root: string; hostPath: string; ticketOnly: boolean }>;

/**
 * THE ONE RULE FOR WHERE A COMMAND READS MESSAGING (HEY-175). A command that runs from any directory names the directory it was started in (`cwd`) and the host file it runs on
 * (`hostPath`, from `hostFilePath`); the answer is the blank {@link TICKET_ONLY_CHECKOUT} when that file is a ticket-only host's, else `resolve(cwd)`. It never reads the project's file from a
 * blank root, and a stray `.agent-org/project.json` in `cwd` is not a ticket host's project. Hand the result to {@link hostMessagingConfig}. `read` reads the host file.
 */
export function messagingSiteOf({ cwd, hostPath, read = readFileSync }: { cwd: string; hostPath: string; read?: typeof readFileSync; }): MessagingSite {
  const ticketOnly = isTicketOnlyHostFile(hostPath, read);
  return { root: ticketOnly ? TICKET_ONLY_CHECKOUT : resolve(cwd), hostPath, ticketOnly };
}

/** The one wording of where messaging is set and was found off, for the `ticketOnly` host whose file is `hostPath`: a command that refuses or reports OFF names it. */
export function messagingOffPlace({ ticketOnly, hostPath }: Pick<MessagingSite, "ticketOnly" | "hostPath">): string {
  return ticketOnly ? `no \`${TICKET_HOST_KEY}\` key, or \`enabled\` is false, in ${hostPath}` : `no \`${KEY_NAME}\` key in ${PROJECT_FILE}`;
}

/** Whether `hostPath`, read with `read`, is the file of a ticket-only host. A path that is unset, or a file that cannot be read or parsed, is not. */
function isTicketOnlyHostFile(hostPath: string | undefined, read: typeof readFileSync): boolean {
  try {
    return hostPath !== undefined && hostPath !== "" && hasTicketOnlyShape(JSON.parse(String(read(hostPath, "utf8"))));
  } catch (error) {
    void error;
    return false;
  }
}

/**
 * Read the `messaging` key of the declaration of the project checked out at `root`: `<root>/.agent-org/project.json`, or the same file under the
 * settings root the host file declares for that checkout (HEY-2, `settingsRootOf`). An unreadable or unparseable file is a refusal and not "off": the file
 * that says whether to message the chairman being unreadable is not the same fact as its saying no.
 * `home` anchors the secret directory, `read` reads the files and `env` names the host file the settings root is looked up in.
 */
export function readMessagingConfig(root: string, { home, read = readFileSync, env = process.env }: { home?: string; read?: typeof readFileSync; env?: Record<string, string | undefined>; } = {}): MessagingOff | MessagingOn {
  const settings = settingsRootOf(root, { env, read: (path) => String(read(path, "utf8")) });
  const path = join(settings, PROJECT_FILE);
  return parseMessagingConfig(parsedFile(path, read), { home, source: path, root, settings });
}

/**
 * Read the `tickets.messaging` key of the host file at `hostPath`, which is the messaging of a ticket-only host (HEY-102): it has no project, so the key is not in a `project.json`.
 * The keys and the refusals are the project's own, and a refusal names the host file and `tickets.messaging.<field>`. An absent key is off, as a project's is: a caller that must
 * tell an absent key from a switched-off one asks {@link ticketHostSetsMessaging}. An unreadable or unparseable file is a refusal and not "off". `home` anchors the secret
 * directory and `read` reads the file.
 */
export function readTicketHostMessagingConfig(hostPath: string, { home, read = readFileSync }: { home?: string; read?: typeof readFileSync; } = {}): MessagingOff | MessagingOn {
  return parseTicketHostMessaging(parsedFile(hostPath, read), hostPath, home);
}

/** Whether the host file at `hostPath`, read with `read`, holds a `tickets.messaging` key at all: a host that sets none has not asked for messaging, which `messaging:listen` says and does not read as OFF. */
export function ticketHostSetsMessaging(hostPath: string, { read = readFileSync }: { read?: typeof readFileSync; } = {}): boolean {
  const host = parsedFile(hostPath, read);
  return isObject(host) && isObject(host.tickets) && Object.hasOwn(host.tickets, KEY_NAME);
}

/**
 * PURE: the messaging of the parsed host file `host` at `hostPath`, read as a ticket-only host's (a test drives every refusal with a plain object); `home` anchors the secret directory.
 * A host with a project has no such source: it reads its project's key, so a `host` that declares one is refused.
 */
export function parseTicketHostMessaging(host: unknown, hostPath: string, home?: string): MessagingOff | MessagingOn {
  if (!isObject(host)) throw new MessagingConfigRefusal("(file)", "it must be a JSON object", { source: hostPath });
  if (!hasTicketOnlyShape(host)) throw new MessagingConfigRefusal(TICKET_HOST_KEY, "this host declares a project: messaging is set in its project.json's messaging key", { source: hostPath });
  return parseMessagingConfig(host.tickets, { home, source: hostPath, key: TICKET_HOST_KEY, projectless: true });
}

/** Refuses the `tickets.messaging` of the host file whose text is `text`, at `hostPath`, when the host is ticket-only and the reader refuses it. A host with a project is left to the tickets reader, which refuses the key there. */
export function refuseTicketHostMessaging(text: string, hostPath: string): void {
  const host: unknown = JSON.parse(text);
  if (hasTicketOnlyShape(host)) parseTicketHostMessaging(host, hostPath);
}

function parsedFile(path: string, read: typeof readFileSync): unknown {
  return parsedDeclaration(declarationText(path, read), path);
}

function declarationText(path: string, read: typeof readFileSync): string {
  try {
    return String(read(path, "utf8"));
  } catch (cause) {
    throw new MessagingConfigRefusal("(file)", "the declaration cannot be read", { source: path, options: { cause } });
  }
}

function parsedDeclaration(text: string, path: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new MessagingConfigRefusal("(file)", "it is not valid JSON", { source: path, options: { cause } });
  }
}

/** What {@link parseMessagingConfig} reads the key against: where `home` anchors the secret directory, `root` and `settings` the project's folders, and where the key is. */
type ParseOptions = Readonly<{
  home?: string;
  /** The file a refusal names. */
  source?: string;
  /** The dotted path of the key in that file, which a refusal names. */
  key?: string;
  root?: string;
  settings?: string;
  /** True for a ticket-only host: there is no project, so no `milestones` file to hold. */
  projectless?: boolean;
}>;

/** What reading the key needs besides the key: where it is read from (`place`), `home`, and the project's folders, or null for a host with no project. */
type KeyContext = Readonly<{ place: Place; home: string; folders: Readonly<DeclaredFolders> | null }>;

/**
 * PURE: a test drives every refusal with a plain object. `parsed` is the object that holds the `messaging` key: the whole parsed `project.json`, or the `tickets` block of a ticket-only host's host file.
 * A malformed key is refused by name and never read as off, so no chairman is left waiting for a summary that never comes (an unknown key is refused too, and `null` is not absent).
 * `options` say what a refusal names (`source` and `key`) and where things are anchored: `home` is where `~` and the secret directory are, `root` (the checkout) where a `milestones` file of the
 * repository is, and `settings` (the settings root, `root` unless it is kept apart) where one under `.agent-org/` is.
 */
export function parseMessagingConfig(parsed: unknown, options: ParseOptions = {}): MessagingOff | MessagingOn {
  const { home = homedir(), source = PROJECT_FILE, key = KEY_NAME, root = process.cwd(), settings = root, projectless = false } = options;
  if (!isObject(parsed)) throw new MessagingConfigRefusal("(file)", "it must be a JSON object", { source });
  if (!Object.hasOwn(parsed, KEY_NAME)) return { enabled: false };
  return readKey(parsed[KEY_NAME], { place: { source, key }, home, folders: projectless ? null : { checkout: root, settings } });
}

/**
 * The messaging the key `holder` says, read in the `context` it is held in. A switched-off key is read in full first, so a malformed one is still refused by name and its plugin settings are kept for `enable`.
 * The key holds a plugin's settings, so `enabled` switches it as a provider block does.
 * @param holder the value of the `messaging` key as the file holds it
 * @param context where the key is held
 * @param context.place the file and dotted key a refusal names
 * @param context.home the home directory that anchors the secret directory
 * @param context.folders the project's checkout and settings folders, or null for a ticket-only host
 */
function readKey(holder: unknown, context: KeyContext): MessagingOff | MessagingOn {
  if (!isObject(holder)) throw refusalAt(context.place, "", `it must be an object, not ${describe(holder)}`);
  const declared = declaredSettings(holder.provider);
  refuseUnknownKeys({ holder, allowed: new Set([...CORE_KEYS, ...CORE_MESSAGING_SETTINGS, ...declared]), place: context.place, where: "" });
  refuseNonBooleanEnabled(holder.enabled, context.place);
  const config = readOnConfig(holder, context, declared);
  return holder.enabled === false ? { enabled: false } : config;
}

function refuseNonBooleanEnabled(enabled: unknown, place: Place): void {
  if (enabled !== undefined && typeof enabled !== "boolean") {
    throw refusalAt(place, "enabled", `it must be true or false, not ${describe(enabled)}`);
  }
}

function readOnConfig(holder: Record<string, unknown>, { home, place, folders }: KeyContext, declared: string[]): MessagingOn {
  return {
    enabled: true,
    provider: readProvider(holder.provider, place),
    ...fileSettingsOf(holder, { home, place }, declared),
    summary: readSummary(holder.summary, place),
    milestones: readMilestonesPath(holder.milestones, folders, place),
    liveDelivery: readLiveDelivery(holder.liveDelivery, place),
    plugin: Object.fromEntries(declared.filter((name) => !FILE_KEYS.includes(name) && holder[name] !== undefined).map((name) => [name, holder[name]])),
  };
}

function fileSettingsOf(holder: Record<string, unknown>, anchor: Readonly<{ home: string; place: Place }>, declared: string[]): Pick<MessagingOn, "tokenFile" | "chairmanFile" | "announcementsFile"> {
  return {
    tokenFile: declared.includes("tokenFile") ? readSecretReference(holder.tokenFile, "tokenFile", anchor) : null,
    chairmanFile: declared.includes("chairmanFile") ? readSecretReference(holder.chairmanFile, "chairmanFile", anchor) : null,
    announcementsFile: readOptionalSecretReference(holder.announcementsFile, "announcementsFile", anchor),
  };
}

/**
 * The settings the manifest of `provider` declares. For a name that is no provider, every provider's, so that a misspelt key is still the one named, and `readProvider` then
 * refuses the name.
 */
function declaredSettings(provider: unknown): string[] {
  const named = typeof provider === "string" && knownProviders().includes(provider) ? [provider] : knownProviders();
  return [...new Set(named.flatMap((name) => blockSettings(pluginNamed(defaultCatalog(), name)!)))];
}

/**
 * A name for the type, for a message that must say what it found instead.
 * @param value the value whose type the message names
 */
function describe(value: unknown): string {
  if (value === null) return "null";
  return Array.isArray(value) ? "an array" : typeof value;
}

function readProvider(provider: unknown, place: Place): string {
  if (typeof provider !== "string" || provider === "") {
    throw refusalAt(place, "provider", `it must be a non-empty string, not ${describe(provider)}`);
  }
  const known = knownProviders();
  if (!known.includes(provider)) {
    throw refusalAt(place, "provider", `\`${provider}\` is not a provider (known: ${known.join(", ")})`);
  }
  return provider;
}

/**
 * A reference to a secret-bearing file, resolved against the home directory and confined to `~/.config/agent-org/`.
 * The file's content is never read here, and a path that climbs out is refused so the secret reader's error cannot describe a file such as `/etc/shadow`.
 * @param value the path as the key holds it
 * @param field the key's name, which a refusal names
 * @param anchor the home directory and the place the key is read from
 * @param anchor.home the home directory that `~` and the secret directory are under
 * @param anchor.place the file and dotted key a refusal names
 */
function readSecretReference(value: unknown, field: string, { home, place }: Readonly<{ home: string; place: Place }>): string {
  if (typeof value !== "string" || value === "") {
    throw refusalAt(place, field, `it must be a non-empty string, not ${describe(value)}`);
  }
  const directory = join(home, SECRET_DIRECTORY);
  const resolved = resolve(value.startsWith("~/") ? join(home, value.slice(2)) : value);
  if (!resolved.startsWith(directory + sep)) {
    throw refusalAt(place, field, `\`${value}\` is not a file under ~/${SECRET_DIRECTORY}/ (a secret is read by reference from there and nowhere else)`);
  }
  return resolved;
}

/**
 * OPT-IN: an absent key is `null` and there is one destination. A present one is held to the same confinement as `chairmanFile`.
 * It names the file that holds the chat id of the one-way announcements channel, so no file the tool reads holds that id.
 * @param value the path as the key holds it, or undefined when the key is absent
 * @param field the key's name, which a refusal names
 * @param anchor the home directory and the place the key is read from
 */
function readOptionalSecretReference(value: unknown, field: string, anchor: Readonly<{ home: string; place: Place }>): string | null {
  return value === undefined ? null : readSecretReference(value, field, anchor);
}

/**
 * Refuses the first key of `holder` that is not in `allowed`: `where` is its path below the key of `place` (empty for the key's own).
 * A key with a leading underscore is prose, not a setting, so it is never refused.
 */
function refuseUnknownKeys({ holder, allowed, place, where }: Readonly<{ holder: Record<string, unknown>; allowed: Set<string>; place: Place; where: string }>) {
  for (const key of Object.keys(holder)) {
    if (key.startsWith("_") || allowed.has(key)) continue;
    throw refusalAt(place, where === "" ? key : `${where}.${key}`, `unknown key (known: ${[...allowed].join(", ")})`);
  }
}

/**
 * THE SUMMARY IS OPT-IN: an absent key is `null` and constructs no summary source. The chairman does not want a daily message.
 * A PRESENT key keeps its field defaults, so `summary: {}` asks for the 08:00 London one.
 * An explicit `null` is a malformed value to refuse, not an absent one to default, so the defaults are applied only to `undefined`.
 * @param summary the `summary` value as the file holds it, or undefined when the key is absent
 * @param place the file and dotted key a refusal names
 */
function readSummary(summary: unknown, place: Place): { at: string; timezone: string; } | null {
  if (summary === undefined) return null;
  if (!isObject(summary)) throw refusalAt(place, "summary", `it must be an object, not ${describe(summary)}`);
  const holder = summary;
  refuseUnknownKeys({ holder, allowed: ALLOWED_SUMMARY_KEYS, place, where: "summary" });
  return {
    at: readSummaryTime(holder.at === undefined ? DEFAULT_SUMMARY.at : holder.at, place),
    timezone: readTimezone(holder.timezone === undefined ? DEFAULT_SUMMARY.timezone : holder.timezone, place),
  };
}

/**
 * `Intl` is the one authority on which zones exist, and it is the one the summary's own date arithmetic will use.
 * @param timezone the zone name as the file holds it
 * @param place the file and dotted key a refusal names
 */
function readTimezone(timezone: unknown, place: Place) {
  if (typeof timezone !== "string" || timezone === "") {
    throw refusalAt(place, "summary.timezone", `it must be a non-empty string, not ${describe(timezone)}`);
  }
  refuseUnknownTimezone(timezone, place);
  return timezone;
}

function refuseUnknownTimezone(timezone: string, place: Place): void {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: timezone });
  } catch (cause) {
    throw new MessagingConfigRefusal(`${place.key}.summary.timezone`, `\`${timezone}\` is not a timezone this runtime knows`, { source: place.source, options: { cause } });
  }
}

function readSummaryTime(at: unknown, place: Place): string {
  if (typeof at !== "string" || !TIME_OF_DAY.test(at)) {
    throw refusalAt(place, "summary.at", `${JSON.stringify(at)} is not a 24-hour HH:MM time`);
  }
  return at;
}

/**
 * OPT-IN (HEY-69): an absent `value` is `[]`, and no seat is typed into mid-turn. Each name must be one of {@link LIVE_RECIPIENTS}; a refusal names
 * the file of `place`.
 */
function readLiveDelivery(value: unknown, place: Place): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw refusalAt(place, "liveDelivery", `it must be an array of recipient names, not ${describe(value)}`);
  }
  const unknown = value.find((name) => !LIVE_RECIPIENTS.includes(name));
  if (unknown !== undefined) {
    throw refusalAt(place, "liveDelivery", `${JSON.stringify(unknown)} takes no live delivery (known: ${LIVE_RECIPIENTS.join(", ")})`);
  }
  return value;
}

/**
 * THE MILESTONES FILE IS OPT-IN: an absent key is `null`. A present one is a path inside the project, resolved against its root. `folders` is null for a ticket-only host, which has no project to hold one.
 * The project owns that file, and its content is read by `sources/milestones.ts` and checked by `messaging:check`, never by this module.
 * @param value the `milestones` path as the file holds it, or undefined when the key is absent
 * @param folders the project's checkout and settings folders, or null for a ticket-only host
 * @param place the file and dotted key a refusal names
 */
function readMilestonesPath(value: unknown, folders: Readonly<DeclaredFolders> | null, place: Place): string | null {
  if (value === undefined) return null;
  if (folders === null) throw refusalAt(place, "milestones", "a ticket-only host has no project to hold a milestones file");
  if (typeof value !== "string" || value === "") throw refusalAt(place, "milestones", `it must be a non-empty path, not ${describe(value)}`);
  const root = folderOf(value, folders);
  const resolved = resolve(root, value);
  if (!resolved.startsWith(resolve(root) + sep)) {
    throw refusalAt(place, "milestones", `\`${value}\` is not a file inside the project (the declaration is the project's own and is read from there)`);
  }
  return resolved;
}
