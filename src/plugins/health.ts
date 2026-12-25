// @ts-check
import { singleQuoted } from "../lib/single-quoted.ts";
import type { SchemaEntry } from "../ticket-mode/config-schema/config-schema.ts";
import { isActive } from "../ticket-mode/providers/providers.ts";
import type { BlockReport } from "../ticket-mode/providers/setting-reads.types.ts";
import type { Providers } from "../ticket-mode/providers/providers.types.ts";
import { blockOf, CONCERN_LABEL, CONCERNS, type Concern, REQUIRED_CONCERNS } from "./concerns.ts";
import type { LoadResult } from "./loader.ts";
import { installCommandOf, messagingReport, type Plan, planDisable, planEnable, planInstallOrSwitch, type PlanContext, PluginCommandRefusal, planUninstall, replacementOf } from "./manage.ts";
import type { Catalog, CatalogPlugin, PluginCheck } from "./manifest.ts";
import { pluginsOfConcern } from "./registry.ts";
import { enableRefusal } from "./rules.ts";
import { heldValue, isPlace, pointerOf, secretPlace } from "./secret-place.ts";
import { readsConcernContract, unreadMajorRefusal } from "./version.ts";
import { type MessagingPlace, messagingKeyAt, messagingPlaceOf, type MessagingState, PROJECT_MESSAGING, whereOf } from "./view.ts";

/**
 * A plugin that loaded and whose own checks fail stays enabled, with those checks on its row.
 * The state is shown in words and never by colour alone.
 */
export type HealthState = "enabled" | "disabled" | "not installed" | "failed";

/** What the controls of a row are called, in the order they are drawn. `configure` opens the plugin's own settings. */
export type ControlName = "install" | "enable" | "disable" | "uninstall" | "configure";

/** Why a plugin is failed and the one thing to do, in doctor's words, so the page's red row and `atomaut doctor` agree word for word. */
export type Failure = Readonly<{ why: string; fix: string }>;

/**
 * Where a secret the page takes is stored (A11-445): the file or Keychain service in the words a person reads (`the file ~/.config/agent-org/linear.key`), and the schema key a save also
 * points at it when the file names no place yet, or null.
 */
export type SecretField = Readonly<{ place: string; sets: string | null }>;

/**
 * The command that sets one secret setting of a plugin, filled from the setting's value, the setting it is for, and its write-only field, or null when the page does not take it.
 * A secret is never in an entry: only the command that sets it, and the place its field stores it, are.
 */
export type SecretCommand = Readonly<{ setting: string; command: string; field: SecretField | null }>;

/**
 * What a control does when asked: the sentence that confirms it first, when it needs one.
 * The controls are the CLI's plans, asked and not written, so a refused control carries the CLI's own sentence.
 */
export type Controls = Readonly<{
  /** The controls this row draws, each offered or, when `refused` names it, drawn off with the refusal's sentence beside it. A refused control that is not offered is its sentence alone. */
  offered: readonly ControlName[];
  refused: Readonly<Partial<Record<ControlName, string>>>;
  /** The sentence the page asks to be confirmed before it acts: Uninstall always, and an Install that replaces another plugin. */
  confirm: Readonly<Partial<Record<"install" | "uninstall", string>>>;
}>;

/** A setting the page asks for when it installs the plugin (HEY-239): its name, the value it suggests, and the manifest's explanation of it. */
export type InstallSetting = Readonly<{ setting: string; suggested: string; explanation: string }>;

export type PluginEntry = Readonly<{
  name: string;
  concern: Concern;
  /** atomaut's own release: a bundled or built-in plugin is built and versioned with it (Decision 3 of A11-157). */
  version: string;
  contract: string;
  /** `plugins/<name>`, or `core, until A11-xxx`. */
  where: string;
  description: string;
  state: HealthState;
  /** Whether a block of the host (or the project's `messaging` key) names the plugin. */
  installed: boolean;
  /** Whether the concern runs this plugin: it is named and not switched off. */
  enabled: boolean;
  checks: readonly PluginCheck[];
  failure: Failure | null;
  controls: Controls;
  /** `atomaut plugin install <name>`, with `--replace` over another plugin and a `--set` of each suggested value or placeholder, as `installCommandOf` says. */
  installCommand: string;
  /** The command for each secret the plugin takes. Empty for a plugin that needs none. */
  secrets: readonly SecretCommand[];
  /** What the page asks for in the install's dialog, in manifest order: one entry per `atInstall` setting, none for a plugin that asks for nothing. */
  installSettings: readonly InstallSetting[];
  /** The schema keys of the plugin's own settings (`tickets.providers.<block>.<name>`, with `<role>` for a map's name), which the page draws under Configure. */
  settingKeys: readonly string[];
}>;

/** What a concern shows when no plugin runs: the sentence, and the commands that add or enable one. */
export type Empty = Readonly<{ text: string; commands: readonly string[] }>;

export type ConcernEntry = Readonly<{
  concern: Concern;
  label: string;
  /** The file the concern is configured in: a block of the host file, or the project's `messaging` key. A change to it is checked against that file's `base`. */
  file: "host.json" | "project.json";
  required: boolean;
  /** The plugin that runs the concern, or null. */
  enabled: string | null;
  empty: Empty | null;
  plugins: readonly PluginEntry[];
}>;

export type PluginHealth = Readonly<{
  version: string;
  /** What the project's `messaging` key says, which doctor's messaging section words: the plugin it names and whether it is on, and none of its settings (the answer goes to the page). */
  messaging: MessagingState;
  /** Why the plugin the `messaging` key names could not be asked for its checks, when it names one the registry does not hold. */
  messagingFailure: Failure | null;
  concerns: readonly ConcernEntry[];
  /** Packages the registry refused, which name no concern: a red row each. */
  refused: readonly Readonly<{ plugin: string; failure: Failure }>[];
}>;

export type HealthInput = Readonly<{
  catalog: Catalog;
  providers: Providers;
  messaging: MessagingState;
  load: Pick<LoadResult, "loaded" | "unbuilt" | "refusals">;
  /** The checks each loaded (or unbuilt) plugin reported, by plugin name. */
  checks: Readonly<Record<string, readonly PluginCheck[]>>;
  /** Why the project's `messaging` key is not usable, when the plugin it names could not be asked for its checks (its words, with the fix). */
  messagingFailure?: Failure | null;
  /** atomaut's release, as `vX.Y.Z`. */
  version: string;
  /** The machine's platform, which decides whether a Keychain secret is taken on the page (A11-445). This process's when left out. */
  platform?: string;
}>;

const UNREAD_FIX = "update atomaut, or update the plugin to a contract major atomaut reads";
const REFUSED_PACKAGE_FIX = "fix the plugin's package.json, or remove the plugin";
const LOADER_FIX = "update atomaut, or the plugin";
const ENABLE_FIX = "fix the check it summarises";

/**
 * A value as one word of a shell command: bare when it holds only characters a shell leaves alone (a path with `~` stays one a shell expands), else in single quotes, so a space or a metacharacter in it is text.
 * @param value the text to put in a command
 */
const shellWord = (value: string): string => (/^[A-Za-z0-9_@%+=:,./~-]+$/.test(value) ? value : singleQuoted(value));

/**
 * Whether two dotted settings are parts of one setting (`key.path` and `key.keychain`): alternative places of the same secret.
 * @param one a dotted setting, such as `key.path`
 * @param other another dotted setting, such as `key.keychain`
 */
const sameParent = (one: string, other: string): boolean => one.includes(".") && one.slice(0, one.lastIndexOf(".")) === other.slice(0, other.lastIndexOf("."));

const isSecret = (entry: SchemaEntry): boolean => entry.secret !== undefined && typeof entry.setCommand === "string";

/**
 * One account per concern, in the order tracker, code host, publisher, reviewer, exposure, messaging, then the packages the registry refused.
 * @param input the catalog, providers, messaging state, loader result and checks the account is read from
 */
export function pluginHealth(input: HealthInput): PluginHealth {
  const context: PlanContext = { providers: input.providers, catalog: input.catalog, messaging: input.messaging };
  return {
    version: input.version,
    messaging: input.messaging.provider === null ? input.messaging : { ...input.messaging, settings: {} },
    messagingFailure: input.messagingFailure ?? null,
    concerns: CONCERNS.map((concern) => concernEntry(concern, input, context)),
    refused: input.catalog.refusals.map(({ plugin, why }) => ({ plugin, failure: { why, fix: REFUSED_PACKAGE_FIX } })),
  };
}

function concernEntry(concern: Concern, input: HealthInput, context: PlanContext): ConcernEntry {
  const plugins = pluginsOfConcern(input.catalog, concern).filter(({ where }) => where !== "fake").map((plugin) => entryOf(plugin, input, context));
  const report = reportOf(concern, context);
  const running = isActive(report) && report.provider !== "none" ? report.provider : null;
  return { concern, label: CONCERN_LABEL[concern], file: blockOf(concern) === null ? (input.messaging.place ?? PROJECT_MESSAGING).file : "host.json", required: REQUIRED_CONCERNS.includes(concern), enabled: running, empty: running === null ? emptyOf(concern, plugins) : null, plugins };
}

function reportOf(concern: Concern, { providers, messaging }: PlanContext): BlockReport {
  const block = blockOf(concern);
  return block === null ? messagingReport(messaging) : providers.blocks[block];
}

/**
 * The messaging key the reader or the loader refused fails the plugin it names, in the words doctor's row has.
 * @param plugin the catalog plugin the entry is for
 * @param input the health inputs the entry is read from
 * @param context the plans the controls are asked from
 */
function entryOf(plugin: CatalogPlugin, input: HealthInput, context: PlanContext): PluginEntry {
  const report = reportOf(plugin.concern, context);
  const named = report.provider === plugin.name;
  const installed = named && report.from === "block";
  const enabled = named && report.enabled;
  const checks = input.checks[plugin.name] ?? [];
  const failure = (plugin.concern === "messaging" && enabled ? input.messagingFailure : null) ?? failureOf(plugin, input, checks);
  const { place, secrets, commandOnly } = installSetupOf(plugin, report, input);
  const state: HealthState = failure !== null ? "failed" : enabled ? "enabled" : named ? "disabled" : "not installed";
  return { name: plugin.name, concern: plugin.concern, version: input.version, contract: plugin.contract, where: whereOf(plugin), description: plugin.description, state, installed, enabled,
    checks, failure, controls: controlsOf(plugin, { installed, enabled, commandOnly }, context), installCommand: installCommandOf(plugin, report), secrets, installSettings: installSettingsOf(plugin), settingKeys: Object.values(plugin.settings).map((entry) => messagingKeyAt(entry.key, place)) };
}

function installSetupOf(plugin: CatalogPlugin, report: BlockReport, input: HealthInput): Readonly<{ place: MessagingPlace; secrets: readonly SecretCommand[]; commandOnly: boolean }> {
  const place = plugin.concern === "messaging" ? messagingPlaceOf(input.messaging) : PROJECT_MESSAGING;
  const secrets = secretsOf(plugin, report, { platform: input.platform ?? process.platform, place });
  return { place, secrets, commandOnly: isInstalledByCommandOnly(plugin, secrets) };
}

/** Whether the page can leave the command of `setting` of `plugin` to the host: the install asks for it in its dialog, or the plugin does without it (`absent: "default"`). */
const isGivenAtInstall = (plugin: CatalogPlugin, setting: string): boolean => plugin.settings[setting]?.atInstall !== undefined || plugin.settings[setting]?.absent === "default";

/**
 * Whether the page cannot give `plugin` everything its install needs. A setting with a `placeholder` is the person's own to write (HEY-308). One of its `secrets` with no field, and no sibling with one
 * (the Linear key's Keychain service off a Mac has `key.path`), is set on the host (A11-445).
 */
function isInstalledByCommandOnly(plugin: CatalogPlugin, secrets: readonly SecretCommand[]): boolean {
  if (Object.values(plugin.settings).some((entry) => entry.placeholder !== undefined)) return true;
  return secrets.some((secret) => secret.field === null && !isGivenAtInstall(plugin, secret.setting) && !secrets.some((other) => other.field !== null && sameParent(other.setting, secret.setting)));
}

/** What the page asks for when it installs `plugin`: each `atInstall` setting, in manifest order, as `installSettings` says. */
const installSettingsOf = (plugin: CatalogPlugin): readonly InstallSetting[] => Object.entries(plugin.settings)
  .flatMap(([setting, { atInstall, explanation }]) => (atInstall === undefined ? [] : [{ setting, suggested: atInstall, explanation }]));

function controlsOf(plugin: CatalogPlugin, flags: Flags, context: PlanContext): Controls {
  const drawn = changingControls(plugin, flags, context);
  const configurable = (flags.installed || flags.enabled) && Object.keys(plugin.settings).length > 0;
  if (configurable) drawn.offered.push("configure");
  return drawn;
}

/** `commandOnly`: whether the page cannot give the plugin what its install needs, so it is installed from the CLI. */
type Flags = Readonly<{ installed: boolean; enabled: boolean; commandOnly: boolean }>;

/** The controls of one plugin while they are drawn. */
type Drawn = { offered: ControlName[]; refused: Partial<Record<ControlName, string>>; confirm: Partial<Record<"install" | "uninstall", string>> };

/** The controls of `plugin` that change whether it is installed or on, as `flags` and `context` have it. */
function changingControls(plugin: CatalogPlugin, flags: Flags, context: PlanContext): Drawn {
  if (flags.installed) return installedControls(plugin, flags, context);
  return flags.commandOnly ? commandOnlyControls(plugin, context) : installControls(plugin, context);
}

/**
 * No button for a `plugin` installed from the CLI. One that an old key still names keeps the sentence `context` refuses its install with, which says how to move the key (HEY-308).
 */
function commandOnlyControls(plugin: CatalogPlugin, context: PlanContext): Drawn {
  const report = reportOf(plugin.concern, context);
  const namedByOldKey = report.from === "aliases" && report.provider === plugin.name;
  const refusal = namedByOldKey ? refusalOf(() => planInstallOrSwitch(plugin.name, context)) : null;
  return { offered: [], refused: refusal === null ? {} : { install: refusal }, confirm: {} };
}

/** An installed `plugin` is switched on or off, as `flags` says it is now, and uninstalled once that is confirmed. `context` plans each. */
function installedControls(plugin: CatalogPlugin, flags: Flags, context: PlanContext): Drawn {
  const { name, concern } = plugin;
  const toggle = flags.enabled ? "disable" : "enable";
  const toggleRefusal = refusalOf(() => (flags.enabled ? planDisable(name, context) : planEnable(name, context)));
  const uninstallRefusal = refusalOf(() => planUninstall(name, context));
  const uninstall = `Uninstall ${name}? Its block is removed, with its settings, so the ${CONCERN_LABEL[concern]} takes its default.`;
  return { ...offering([[toggle, toggleRefusal], ["uninstall", uninstallRefusal]]), confirm: { uninstall } };
}

/** The controls `offers` names, each with the refusal it would get, if any. */
function offering(offers: readonly (readonly [ControlName, string | null])[]): Pick<Drawn, "offered" | "refused"> {
  const refused = offers.filter(([, refusal]) => refusal !== null);
  return { offered: offers.map(([control]) => control), refused: Object.fromEntries(refused) };
}

/** A `plugin` that is not installed is installed, with a confirmation when `context` says it replaces another. */
function installControls(plugin: CatalogPlugin, context: PlanContext): Drawn {
  const { name } = plugin;
  const refusal = enableRefusal(plugin) ?? refusalOf(() => planInstallOrSwitch(name, context));
  const replacement = refusal === null ? replacementOf(name, context) : null;
  const confirm = replacement === null ? {} : { install: replaceQuestion(plugin, replacement) };
  return { ...offering([["install", refusal]]), confirm };
}

function replaceQuestion({ name, concern }: CatalogPlugin, { replaced, dropped }: NonNullable<ReturnType<typeof replacementOf>>): string {
  const lost = dropped.length === 0 ? "no setting is lost" : `its settings ${dropped.join(", ")} are dropped, since ${name} does not declare them`;
  return `Install ${name}? It replaces ${replaced} as the ${CONCERN_LABEL[concern]}: ${lost}.`;
}

/**
 * The sentence a plan refuses with, or null when it would go ahead.
 * @param plan the plan to make, which throws when it refuses
 */
function refusalOf(plan: () => Plan): string | null {
  try {
    plan();
    return null;
  } catch (error) {
    if (error instanceof PluginCommandRefusal) return error.message;
    throw error;
  }
}

function failureOf(plugin: CatalogPlugin, input: HealthInput, checks: readonly PluginCheck[]): Failure | null {
  if (!readsConcernContract(plugin.concern, plugin.contract)) return { why: unreadMajorRefusal(plugin.name, plugin.concern, { version: plugin.contract }), fix: UNREAD_FIX };
  const refusal = input.load.refusals.find((candidate) => candidate.plugin === plugin.name);
  return refusal === undefined ? null : loaderFailure(refusal.why, checks);
}

/**
 * The failure of a plugin the loader refused: its own failing check says why when `create` threw (a key that cannot be read), else the loader's words.
 * @param why the loader's words for the refusal
 * @param checks the checks the plugin reported
 */
function loaderFailure(why: string, checks: readonly PluginCheck[]): Failure {
  const failing = checks.find((check) => !check.ok);
  return failing === undefined ? { why, fix: LOADER_FIX } : { why: failing.detail, fix: failing.fix ?? ENABLE_FIX };
}

/** The machine's `platform` and the `place` its messaging keys are read at, which a secret field names. */
type SecretHost = Readonly<{ platform: string; place: MessagingPlace }>;

function secretsOf(plugin: CatalogPlugin, report: BlockReport, host: SecretHost): readonly SecretCommand[] {
  return Object.entries(plugin.settings).filter(([, entry]) => isSecret(entry))
    .map(([setting, entry]) => ({ setting, command: fillCommand(entry.setCommand!, report.provider === plugin.name ? heldValue(setting, report) : undefined), field: fieldOf({ plugin, setting, report, host }) }));
}

/**
 * The command a template becomes: `{value}` is the setting's value, quoted for the shell, and `{value|fallback}` takes the template's own fallback when the file holds none (`<value>` when there
 * is none either).
 * @param template the command, with `{value}` or `{value|fallback}` where the setting's value goes
 * @param value the setting's value as the file holds it, or nothing when it holds none
 */
export function fillCommand(template: string, value: unknown): string {
  const held = typeof value === "string" && value !== "" ? shellWord(value) : null;
  return template.replace(/\{value(?:\|([^}]*))?\}/g, (_match, fallback: string | undefined) => held ?? fallback ?? "<value>");
}

/**
 * The write-only field of a secret, or null when the page does not take it.
 * @param options the secret and the machine it is read on
 * @param options.plugin the plugin the secret belongs to
 * @param options.setting the name of the secret setting
 * @param options.report the block report the plugin's provider is read from
 * @param options.host the machine's platform and the place its messaging keys are read at
 */
function fieldOf({ plugin, setting, report, host }: Readonly<{ plugin: CatalogPlugin; setting: string; report: BlockReport; host: SecretHost }>): SecretField | null {
  const found = secretPlace(plugin, setting, { report, platform: host.platform });
  if (!isPlace(found)) return null;
  const place = found.kind === "path" ? `the file ${found.place}` : `the Keychain service ${found.place}`;
  return { place, sets: found.held ? null : messagingKeyAt(pointerOf(plugin, setting, found.place).key, host.place) };
}

/**
 * The empty state of a concern with no plugin running: the required ones cannot run the board, the optional ones say "None". Each gives the command that fixes it, one per plugin: the installed ones'
 * `enable` first, so a concern with a second plugin (GitHub Issues beside Linear) still offers the one already on the machine before an install.
 * @param concern the concern with no plugin running
 * @param plugins the plugin entries of the concern, each with its command
 */
function emptyOf(concern: Concern, plugins: readonly PluginEntry[]): Empty {
  const label = CONCERN_LABEL[concern];
  const commands = [...plugins.filter(({ installed }) => installed).map(({ name }) => `atomaut plugin enable ${name}`), ...plugins.filter(({ installed }) => !installed).map(({ installCommand }) => installCommand)];
  return { text: REQUIRED_CONCERNS.includes(concern) ? `No ${label} enabled: the board cannot run` : "None", commands };
}

/**
 * The plugin entries doctor prints a section for: the one a block names (enabled or disabled) and any that failed. A plugin no block names, and that is whole, is for `plugin list`.
 * @param concern the concern whose plugin entries are listed
 */
export const sectionPlugins = (concern: ConcernEntry): readonly PluginEntry[] => concern.plugins.filter((plugin) => plugin.state === "failed" || plugin.enabled || plugin.installed);

/**
 * A section's header in doctor: the concern, the plugin, its state and contract and where its code lives, such as `tracker: linear (enabled, contract 1.1, plugins/linear)`.
 * @param label the concern's label, as doctor prints it
 * @param plugin the plugin the section is for
 */
export const sectionHeader = (label: string, plugin: PluginEntry): string => `${label}: ${plugin.name} (${plugin.state}, contract ${plugin.contract}, ${plugin.where})`;
