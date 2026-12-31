// @ts-check
import { singleQuoted } from "../../lib/text/single-quoted.ts";
import type { SchemaEntry } from "../../ticket-mode/config-schema/config-schema.types.ts";
import { isActive } from "../../ticket-mode/providers/providers.ts";
import type { BlockReport } from "../../ticket-mode/providers/setting-reads.types.ts";
import type { Concern } from "../concerns.ts";
import { blockOf, CONCERN_LABEL, CONCERNS, REQUIRED_CONCERNS } from "../concerns.ts";
import { doesReadConcernContract, unreadMajorRefusal } from "../contract-compatibility/version.ts";
import { planDisable, planEnable, planInstallOrSwitch, planUninstall, replacementOf } from "../management/manage.ts";
import type { PlanContext, PlanMaker } from "../management/manage.types.ts";
import { installCommandOf } from "../management/manage/install-command.ts";
import { PluginCommandRefusalError } from "../management/manage/refusal.ts";
import { messagingReport } from "../management/manage/target.ts";
import { enableRefusal } from "../management/rules.ts";
import { messagingKeyAt, messagingPlaceOf, PROJECT_MESSAGING, whereOf } from "../management/view.ts";
import type { CatalogPlugin } from "../manifest.types.ts";
import type { PluginCheck } from "../manifest/doctor.types.ts";
import { pluginsOfConcern } from "../registry.ts";
import type { ConcernEntry, ControlName, Controls, Drawn, Empty, Failure, FieldOfInput, Flags, HealthInput, HealthState, InstallSetting, InstallSetup, PluginEntry, PluginHealth, PluginStateFlags, SecretCommand, SecretEntry, SecretField, SecretHost } from "./health.types.ts";
import { heldValue, isPlace, pointerOf, secretPlace } from "./secret-place.ts";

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
const isSameParent = (one: string, other: string): boolean => one.includes(".") && one.slice(0, one.lastIndexOf(".")) === other.slice(0, other.lastIndexOf("."));

const isSecret = (entry: SchemaEntry): entry is SecretEntry => entry.secret !== undefined && typeof entry.setCommand === "string";

/**
 * One account per concern, in the order tracker, code host, publisher, reviewer, exposure, messaging, then the packages the registry refused.
 * @param input the catalog, providers, messaging state, loader result and checks the account is read from
 */
export function pluginHealth(input: HealthInput): PluginHealth {
  const context: PlanContext = { providers: input.providers, catalog: input.catalog, messaging: input.messaging };
  return {
    version: input.version,
    messaging: input.messaging.provider === null ? input.messaging : { ...input.messaging, settings: {} },
    messagingFailure: input.messagingFailure,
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
  const isNamed = report.provider === plugin.name;
  const isInstalled = isNamed && report.from === "block";
  const enabled = isNamed && report.enabled;
  const checks = input.checks[plugin.name] ?? [];
  const failure = (enabled && plugin.concern === "messaging" ? input.messagingFailure : null) ?? failureOf(plugin, input, checks);
  const { place, secrets, commandOnly } = installSetupOf(plugin, report, input);
  const state = stateOf({ isFailed: failure !== null, isEnabled: enabled, isNamed });
  return { name: plugin.name, concern: plugin.concern, version: input.version, contract: plugin.contract, where: whereOf(plugin), description: plugin.description, state, installed: isInstalled, enabled,
    checks, failure, unread: input.unread?.[plugin.name] ?? null, controls: controlsOf(plugin, { installed: isInstalled, enabled, commandOnly }, context), installCommand: installCommandOf(plugin, report), secrets, installSettings: installSettingsOf(plugin), settingKeys: Object.values(plugin.settings).map((entry) => messagingKeyAt(entry.key, place)) };
}

function installSetupOf(plugin: CatalogPlugin, report: BlockReport, input: HealthInput): InstallSetup {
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
  return secrets.some((secret) => secret.field === null && !isGivenAtInstall(plugin, secret.setting) && secrets.every((other) => other.field === null || !isSameParent(other.setting, secret.setting)));
}

/**
 * The state a plugin is shown in: failed when its checks or load failed, else enabled, else disabled when it is named, else not installed.
 * @param flags what decides the state
 * @param flags.isFailed whether its checks or load failed
 * @param flags.isEnabled whether it is enabled
 * @param flags.isNamed whether its block names it
 */
const stateOf = ({ isFailed, isEnabled, isNamed }: PluginStateFlags): HealthState => {
  if (isFailed) return "failed";
  if (isEnabled) return "enabled";
  return isNamed ? "disabled" : "not installed";
};

/** What the page asks for when it installs `plugin`: each `atInstall` setting, in manifest order, as `installSettings` says. */
const installSettingsOf = (plugin: CatalogPlugin): readonly InstallSetting[] => Object.entries(plugin.settings)
  .flatMap(([setting, { atInstall, explanation }]) => (atInstall === undefined ? [] : { setting, suggested: atInstall, explanation }));

function controlsOf(plugin: CatalogPlugin, flags: Flags, context: PlanContext): Controls {
  const drawn = changingControls(plugin, flags, context);
  const configurable = (flags.installed || flags.enabled) && Object.keys(plugin.settings).length > 0;
  if (configurable) drawn.offered.push("configure");
  return drawn;
}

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
  const isNamedByOldKey = report.from === "aliases" && report.provider === plugin.name;
  const refusal = isNamedByOldKey ? refusalOf(() => planInstallOrSwitch(plugin.name, context)) : null;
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
function refusalOf(plan: PlanMaker): string | null {
  try {
    plan();
    return null;
  } catch (error) {
    if (error instanceof PluginCommandRefusalError) return error.message;
    throw error;
  }
}

function failureOf(plugin: CatalogPlugin, input: HealthInput, checks: readonly PluginCheck[]): Failure | null {
  if (!doesReadConcernContract(plugin.concern, plugin.contract)) return { why: unreadMajorRefusal(plugin.name, plugin.concern, { version: plugin.contract }), fix: UNREAD_FIX };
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

function secretsOf(plugin: CatalogPlugin, report: BlockReport, host: SecretHost): readonly SecretCommand[] {
  return Object.entries(plugin.settings).flatMap(([setting, entry]) => (isSecret(entry) ? [secretCommandOf(entry, { plugin, setting, report, host })] : []));
}

/**
 * The command that sets one secret, and its write-only field.
 * @param entry the secret's schema entry
 * @param entry.setCommand the template of the command that sets it
 * @param input the plugin, the setting's name, its block report and the machine
 */
function secretCommandOf({ setCommand }: SecretEntry, input: FieldOfInput): SecretCommand {
  const { plugin, setting, report } = input;
  return { setting, command: fillCommand(setCommand, report.provider === plugin.name ? heldValue(setting, report) : undefined), field: fieldOf(input) };
}

/**
 * The command a template becomes: `{value}` is the setting's value, quoted for the shell, and `{value|fallback}` takes the template's own fallback when the file holds none (`<value>` when there
 * is none either).
 * @param template the command, with `{value}` or `{value|fallback}` where the setting's value goes
 * @param value the setting's value as the file holds it, or nothing when it holds none
 */
export function fillCommand(template: string, value: unknown): string {
  const held = typeof value === "string" && value !== "" ? shellWord(value) : null;
  return template.replaceAll(/\{value(?:\|([^}]*))?\}/g, (_match, fallback: string | undefined) => held ?? fallback ?? "<value>");
}

/**
 * The write-only field of a secret, or null when the page does not take it.
 * @param options the secret and the machine it is read on
 * @param options.plugin the plugin the secret belongs to
 * @param options.setting the name of the secret setting
 * @param options.report the block report the plugin's provider is read from
 * @param options.host the machine's platform and the place its messaging keys are read at
 */
function fieldOf({ plugin, setting, report, host }: FieldOfInput): SecretField | null {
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
