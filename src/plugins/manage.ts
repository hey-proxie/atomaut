// @ts-check
import { CORE_MESSAGING_SETTINGS } from "../messaging/config.ts";
import { attempt } from "../lib/attempt.ts";
import { singleQuoted } from "../lib/single-quoted.ts";
import type { Change, EditFile } from "../ticket-mode/settings-view/settings-edit.ts";
import { concernSettingsOf, DEFAULT_PROVIDER, isActive } from "../ticket-mode/providers/providers.ts";
import type { BlockReport } from "../ticket-mode/providers/setting-reads.types.ts";
import type { Providers } from "../ticket-mode/providers/providers.types.ts";
import { blockOf, CONCERN_LABEL, type Concern, type ProviderBlock } from "./concerns.ts";
import type { Catalog, CatalogPlugin, PluginSettings } from "./manifest.ts";
import { blockSettings, pluginNamed } from "./registry.ts";
import { enableRefusal, fakeRefusal, onlyOneSentence } from "./rules.ts";
import { messagingPlaceOf, type MessagingState } from "./view.ts";

/** A command the plugin CLI refuses, with the sentence that says why and what to do. */
export class PluginCommandRefusal extends Error {}

/**
 * What the command would do: the keys to write (in `file`, the host file unless it says `project.json`), and the sentence that says what it did. No changes is a command that found
 * nothing to do, and says so. `leaves` is the plugin the change switches off while it is still the enabled one, with the settings it has: the CLI releases it first. `ownTerminal` is
 * the `terminal` setting a switch drops when its address names the machine of the plugin it leaves.
 * Plans are pure: they write and read nothing. The reader has the last word, so a plan it refuses is never written, and a rule a plan states is only the kinder way to say one the reader keeps anyway.
 */
export type Plan = Readonly<{
  changes: readonly Change[];
  said: string;
  file?: EditFile;
  leaves?: Readonly<{ plugin: CatalogPlugin; settings: PluginSettings }>;
  ownTerminal?: Readonly<{ key: string; address: string }>;
}>;

export type PlanContext = Readonly<{ providers: Providers; catalog: Catalog; messaging: MessagingState }>;

/** Where a concern's settings are: the file, and the key of the block (`tickets.providers.<block>`, `messaging` or `tickets.messaging`). */
type Place = Readonly<{ file: EditFile; block: string }>;

type Target = Readonly<{ plugin: CatalogPlugin; place: Place; report: BlockReport }>;

const refuse = (message: string): never => {
  throw new PluginCommandRefusal(message);
};

const placeOf = (block: ProviderBlock): Place => ({ file: "host.json", block: `tickets.providers.${block}` });

const keyOf = (place: Place, setting?: string): string => (setting === undefined ? place.block : `${place.block}.${setting}`);

/**
 * Whether the place names this plugin, whether or not it is enabled: the plugin is installed.
 * @param target the plugin, the place it is configured in and that place as the reader found it
 * @param target.plugin the plugin
 * @param target.report the place as the reader found it
 */
const isInstalled = ({ plugin, report }: Target): boolean => report.from === "block" && report.provider === plugin.name;

/**
 * The settings the place holds, by name: what the file holds, and not what a setting defaults to.
 * @param report the place as the reader found it
 */
const heldSettings = (report: BlockReport): [string, unknown][] => Object.entries(report.settings).filter(([, setting]) => setting.value !== undefined).map(([name, setting]) => [name, setting.value]);

/**
 * What the Settings page's Install does: a plugin of a concern whose block names ANOTHER plugin replaces it through the switch (`enable`), which keeps what carries over;
 * a concern that names none, or only its default, is installed (`install`, replacing that default). The CLI's `install --replace` drops the old plugin's settings and the page does not.
 * `given` is what the install's dialog was given for the plugin's `atInstall` settings.
 * @param name the plugin the page installs
 * @param context the providers, catalog and messaging state the plan reads
 * @param given the settings the install's dialog was given, by name
 */
export function planInstallOrSwitch(name: string, context: PlanContext, given: GivenSettings = {}): Plan {
  const { report } = targetOf(name, context);
  const another = otherNamed(report, name);
  if (another !== null && report.from === "block") return planEnable(name, context, given);
  return planInstall(name, { sets: [], replace: another !== null, given }, context);
}

/** The plugin other than `name` that the place in `report` runs on, named by a block or by its default, which an install of `name` has to replace. */
const otherNamed = (report: BlockReport, name: string): string | null => (report.provider !== "none" && report.provider !== name ? report.provider : null);

/** The settings the page's install was given, by name, each a text the person confirmed. They are written with the block, and win over a kept setting of the same name. */
export type GivenSettings = Readonly<Record<string, string>>;

const givenChanges = (place: Place, given: GivenSettings): Change[] => Object.entries(given).map(([name, value]) => ({ key: keyOf(place, name), value }));

/**
 * The plugin named, the place it is configured in and that place as the reader found it; refused by name for a plugin the registry does not hold.
 * Messaging is no block of the host file: its place is the project's `messaging` key, or a ticket-only host's `tickets.messaging`, written through the same path the Settings page uses.
 * @param name the plugin's name
 * @param context the plan's context
 * @param context.providers the blocks of the host file as the reader found them
 * @param context.catalog the plugins the registry holds
 * @param context.messaging the messaging state as the reader found it
 */
function targetOf(name: string, { providers, catalog, messaging }: PlanContext): Target {
  const plugin = pluginNamed(catalog, name);
  if (plugin === undefined) {
    const refused = catalog.refusals.find((refusal) => refusal.plugin === name);
    return refuse(refused === undefined ? `no plugin is named ${name}: \`atomaut plugin list\` shows the plugins` : `plugin ${name} was refused by the registry: ${refused.why}`);
  }
  const block = blockOf(plugin.concern);
  if (block === null) return { plugin, place: messagingPlaceOf(messaging), report: messagingReport(messaging) };
  return { plugin, place: placeOf(block), report: providers.blocks[block] };
}

/**
 * What the messaging key holds (the project's, or a ticket-only host's `tickets.messaging`), shaped as a block the other concerns have: the plugin it names, whether it is enabled, and its settings.
 * @param state the messaging state as the reader found it
 */
export function messagingReport(state: MessagingState): BlockReport {
  if (state.provider === null) return { provider: "none", enabled: false, from: "default", settings: {} };
  const { block } = messagingPlaceOf(state);
  const settings = Object.fromEntries(Object.entries(state.settings).map(([name, value]) => [name, { value, at: `${block}.${name}` }]));
  return { provider: state.provider, enabled: state.enabled, from: "block", settings };
}

/**
 * Writes the plugin's block: its name, `enabled: true`, and the settings given. A block that names another plugin is refused unless `replace`, which names the plugin it replaces
 * and drops its settings (they are that plugin's, and the reader would refuse them beside another's).
 * @param name the plugin to install
 * @param options what to write: the `--set` settings, whether to replace the plugin the block names, and the settings the page was given
 * @param options.sets the `key=value` settings to write
 * @param options.replace whether the plugin the block names is replaced
 * @param options.given the settings the page was given, by name
 * @param context the plan's context
 */
export function planInstall(name: string, options: Readonly<{ sets: readonly string[]; replace: boolean; given?: GivenSettings }>, context: PlanContext): Plan {
  const target = targetOf(name, context);
  const { plugin, place } = target;
  refuseBeforeInstall(target, context.providers);
  const replaced = otherNamed(target.report, plugin.name);
  if (replaced !== null && !options.replace) refuseUnreplaced(target, name, replaced);
  const [dropped, concernKept] = replacedChanges(target, replaced);
  refuseUneditedPlaceholders(plugin, options.sets);
  const changes: Change[] = [...dropped, { key: keyOf(place, "provider"), value: plugin.name }, { key: keyOf(place, "enabled"), value: true }, ...concernKept, ...settingChanges(place, options.sets), ...givenChanges(place, options.given ?? {})];
  const said = replaced === null ? `installed ${name} as the ${CONCERN_LABEL[plugin.concern]}` : `installed ${name} as the ${CONCERN_LABEL[plugin.concern]}, replacing ${replaced}`;
  return { changes, said, file: place.file, ...(replaced === null ? {} : { leaves: leavingOf(target, context.catalog) }) };
}

function refuseBeforeInstall(target: Target, providers: Providers): void {
  refuseFake(target.plugin);
  refuseWhileAliased(target, providers);
}

function refuseUnreplaced(target: Target, name: string, replaced: string): void {
  const { plugin, place, report } = target;
  refuse(`the ${CONCERN_LABEL[plugin.concern]} is ${replaced} (${report.from === "block" ? keyOf(place) : "its default"}) and exactly one ${CONCERN_LABEL[plugin.concern]} plugin is installed: use --replace to replace ${replaced} with ${name}, which drops ${replaced}'s settings`);
}

function replacedChanges(target: Target, replaced: string | null): [Change[], Change[]] {
  const { place, report } = target;
  if (replaced === null || report.from !== "block") return [[], []];
  const concernKept: Change[] = [...concernSettingsKept(target), ...coreMessagingKept(target)].map(([setting, value]) => ({ key: keyOf(place, setting), value }));
  return [[{ key: keyOf(place), remove: true }], concernKept];
}

/** Refuses the printed install command pasted as it stands (HEY-268): a `--set` of `sets` still holding `plugin`'s placeholder. The reader would accept Slack's as `run`, since it names `{prs}` and `{dir}`. */
function refuseUneditedPlaceholders(plugin: CatalogPlugin, sets: readonly string[]): void {
  for (const [name, value] of sets.map(settingOf)) {
    const placeholder = plugin.settings[name]?.placeholder;
    if (placeholder !== undefined && value === placeholder) refuse(`${name} still holds its placeholder: put your own value in place of \`${placeholder}\``);
  }
}

/**
 * The plugin the place leaves when it stops naming it, with the settings it has, or nothing when it was not the enabled one.
 * The CLI releases it while it is still the enabled one, before the file is written, and a release that cannot refuses the change.
 * @param target the plugin the place names, the place and the report as the reader found it
 * @param catalog the plugins the registry holds
 */
function leavingOf(target: Target, catalog: Catalog): Plan["leaves"] {
  const { report } = target;
  const outgoing = report.provider === "none" ? undefined : pluginNamed(catalog, report.provider);
  if (!report.enabled || outgoing === undefined || outgoing.where !== "bundled") return undefined;
  return { plugin: outgoing, settings: Object.fromEntries(heldSettings(report).filter(([name]) => blockSettings(outgoing).includes(name))) };
}

/**
 * Refuses a fake, which the reader accepts (core's tests enable one) and which has no code to run on a host: unless the reader refuses it first, with its own, kinder, sentence.
 * @param plugin the plugin to refuse if it is a fake
 */
function refuseFake(plugin: CatalogPlugin): void {
  const fake = enableRefusal(plugin) === null ? fakeRefusal(plugin) : null;
  if (fake !== null) refuse(fake);
}

/**
 * Refuses while any old key still stands for a setting of the block: the block would be written beside it, and the reader refuses a block and an alias that disagree. Messaging is no block and has no old keys.
 * @param target the plugin and the place it is configured in
 * @param target.plugin the plugin
 * @param target.place the place its settings are in
 * @param providers the blocks of the host file and the old keys the reader found
 */
function refuseWhileAliased({ plugin, place }: Target, providers: Providers): void {
  if (blockOf(plugin.concern) === null) return;
  if (providers.aliases.some(({ new: at }) => at === place.block || at.startsWith(`${place.block}.`))) {
    refuse(`${CONCERN_LABEL[plugin.concern]} settings are still read from old keys: run \`atomaut doctor --fix\` to move them to ${place.block}, then try again`);
  }
}

function settingChanges(place: Place, sets: readonly string[]): Change[] {
  return sets.map(settingOf).map(([name, value]) => {
    if (name === "provider" || name === "enabled") return refuse(`${name} is not a setting to set here: \`atomaut plugin install\` names the plugin and \`enable\` and \`disable\` switch it`);
    return { key: keyOf(place, name), value };
  });
}

/**
 * A `key=value` setting, the value read as JSON where it is JSON (a number, a list, an object) and as text otherwise.
 * @param item the `key=value` text
 */
export function settingOf(item: string): readonly [string, unknown] {
  const at = item.indexOf("=");
  if (at <= 0) return refuse(`${JSON.stringify(item)} is not key=value`);
  const raw = item.slice(at + 1);
  const parsed = attempt((): unknown => JSON.parse(raw));
  return [item.slice(0, at), parsed.ok ? parsed.value : raw];
}

/**
 * The plugin that installing `name` replaces on the page, and the settings of it that do not carry over to `name` and the switch drops, or null when it replaces none: the words of the
 * confirmation the page asks before it installs.
 * @param name the plugin the page installs
 * @param context the plan's context
 */
export function replacementOf(name: string, context: PlanContext): Readonly<{ replaced: string; dropped: readonly string[] }> | null {
  const { plugin, report } = targetOf(name, context);
  if (report.provider === "none" || report.provider === name || report.from !== "block") return null;
  const declared = carriedSettings(plugin);
  return { replaced: report.provider, dropped: heldSettings(report).map(([setting]) => setting).filter((setting) => !declared.includes(setting)) };
}

/** What a switch to `plugin` carries over: what it takes, and, for messaging, core's own keys of the project's `messaging`, which are no provider's (HEY-70). */
function carriedSettings(plugin: CatalogPlugin): string[] {
  return [...takenSettings(plugin), ...(plugin.concern === "messaging" ? CORE_MESSAGING_SETTINGS : [])];
}

/**
 * The settings a plugin's block takes: its own, and its concern's (the reviewer's `required`), which belong to the machine and move with the block from one plugin to another.
 * @param plugin the plugin whose block is written
 */
function takenSettings(plugin: CatalogPlugin): string[] {
  const block = blockOf(plugin.concern);
  return [...blockSettings(plugin), ...(block === null ? [] : concernSettingsOf(block))];
}

/**
 * Switches an installed plugin on. One that is on is left as it is. A plugin of the concern that the place does not name replaces the one it does, with `given` written in its block.
 * @param name the plugin to switch on
 * @param context the plan's context
 * @param given the settings written in the block, by name
 */
export function planEnable(name: string, context: PlanContext, given: GivenSettings = {}): Plan {
  const target = targetOf(name, context);
  refuseFake(target.plugin);
  refuseWhileAliased(target, context.providers);
  if (!isInstalled(target) && target.report.from === "block" && target.report.provider !== "none") return planSwitch(target, context, given);
  refuseUnlessInstalled(target);
  const { place, plugin } = target;
  if (target.report.enabled) return { changes: [], said: `${name} is already enabled` };
  return { changes: [{ key: keyOf(place, "enabled"), value: true }], said: `enabled ${name}: it is the ${CONCERN_LABEL[plugin.concern]} again, with the settings it kept`, file: place.file };
}

/**
 * Switches the place from the plugin it names to `plugin` of the same concern: the block is written again with the new plugin enabled, keeping each setting that carries over and
 * dropping the rest, which are the outgoing plugin's. A `terminal` that names the outgoing plugin's own machine is dropped too, once the CLI has asked the plugin for its name. `given` is written in the new block, and wins over a kept setting of its name.
 * @param target the plugin the place names, the place and its report, and the plugin to switch to
 * @param context the plan's context
 * @param given the settings written in the new block, by name
 */
function planSwitch(target: Target, context: PlanContext, given: GivenSettings = {}): Plan {
  const { plugin, place, report } = target;
  const declared = carriedSettings(plugin);
  const held = heldSettings(report);
  const kept = held.filter(([name]) => declared.includes(name) && !(name in given));
  const dropped = held.filter(([name]) => !declared.includes(name)).map(([name]) => name);
  const changes: Change[] = [{ key: keyOf(place), remove: true }, { key: keyOf(place, "provider"), value: plugin.name }, { key: keyOf(place, "enabled"), value: true },
    ...kept.map(([name, value]): Change => ({ key: keyOf(place, name), value })), ...givenChanges(place, given)];
  const said = `switched the ${CONCERN_LABEL[plugin.concern]} from ${report.provider} to ${plugin.name}, keeping ${kept.length === 0 ? "no settings" : kept.map(([name]) => name).join(", ")}`
    + `${dropped.length === 0 ? "" : ` and dropping ${dropped.join(", ")}, which ${plugin.name} does not declare`}${Object.keys(given).length === 0 ? "" : `, and setting ${Object.keys(given).join(", ")}`}`;
  return { changes, said, file: place.file, leaves: leavingOf(target, context.catalog), ...ownTerminalOf(target, declared) };
}

function ownTerminalOf({ place, report }: Target, declared: string[]): Pick<Plan, "ownTerminal"> {
  const terminal = report.settings.terminal?.value;
  return typeof terminal === "string" && declared.includes("terminal") ? { ownTerminal: { key: keyOf(place, "terminal"), address: terminal } } : {};
}

function refuseUnlessInstalled(target: Target): void {
  if (!isInstalled(target)) refuse(`${target.plugin.name} is not installed: run \`${installCommandOf(target.plugin, target.report)}\``);
}

/**
 * The command that installs `plugin` as the CLI accepts it, `report` being its concern's place: `--replace` over another plugin, and a `--set` of the suggested value for each
 * `atInstall` setting. A `placeholder` setting is set to its placeholder, which the person replaces (HEY-268), and a dangerous one among those set adds `--confirm`.
 * Each is quoted whole, so a `~` is stored as `~` and not as the home of whoever runs it, in a project.json others share.
 * @param plugin the plugin to install
 * @param report the place of the plugin's concern as the reader found it
 */
export function installCommandOf(plugin: CatalogPlugin, report: BlockReport): string {
  const replace = otherNamed(report, plugin.name) === null ? [] : ["--replace"];
  const printed = Object.entries(plugin.settings).flatMap(([setting, { atInstall, placeholder, edit }]) => {
    const value = atInstall ?? placeholder;
    return value === undefined ? [] : [{ word: singleQuoted(`${setting}=${value}`), dangerous: edit.editable && edit.dangerous !== undefined }];
  });
  const confirm = printed.some(({ dangerous }) => dangerous) ? ["--confirm"] : [];
  return ["atomaut plugin install", plugin.name, ...replace, ...printed.flatMap(({ word }) => ["--set", word]), ...confirm].join(" ");
}

/** What a concern does with no plugin: the board publishes nothing, starts no reviewer, serves on loopback only, or tells the chairman nothing. */
const WITHOUT: Readonly<Record<Concern, string>> = {
  tracker: "the board reads no tickets", codeHost: "the board reads no pull requests", publisher: "the board publishes nothing", reviewer: "the board starts no reviewer",
  exposure: "the board is served on loopback only", messaging: "nothing is sent to the chairman and nothing is asked",
};

/**
 * Switches an installed plugin off, keeping its settings. The only tracker and the only code host may not be: that is refused by name, installed or not.
 * @param name the plugin to switch off
 * @param context the plan's context
 */
export function planDisable(name: string, context: PlanContext): Plan {
  const target = targetOf(name, context);
  refuseWhileAliased(target, context.providers);
  const only = onlyOneSentence(target.plugin.concern, name);
  if (only !== null) refuse(`${only}: it cannot be disabled`);
  refuseUnlessInstalled(target);
  if (!target.report.enabled) return { changes: [], said: `${name} is already disabled` };
  const { place, plugin } = target;
  return { changes: [{ key: keyOf(place, "enabled"), value: false }], file: place.file, leaves: leavingOf(target, context.catalog),
    said: `disabled ${name}: ${WITHOUT[plugin.concern]}, and its settings are kept for \`enable\`` };
}

/**
 * Removes the plugin's block, so its concern takes its default. The only tracker and the only code host may not be: their default would put the same plugin back.
 * @param name the plugin to uninstall
 * @param context the plan's context
 */
export function planUninstall(name: string, context: PlanContext): Plan {
  const target = targetOf(name, context);
  refuseWhileAliased(target, context.providers);
  const only = onlyOneSentence(target.plugin.concern, name);
  if (only !== null) refuse(`${only}: it cannot be uninstalled, since its default would put ${name} back`);
  refuseUnlessInstalled(target);
  const { place, plugin } = target;
  const fallback = plugin.concern === "messaging" ? "none" : DEFAULT_PROVIDER[blockOf(plugin.concern)!];
  const kept = concernSettingsKept(target);
  const changes: Change[] = [{ key: keyOf(place), remove: true }, ...(kept.length === 0 ? [] : [{ key: keyOf(place, "provider"), value: fallback }, ...kept.map(([setting, value]): Change => ({ key: keyOf(place, setting), value }))])];
  return { changes, file: place.file, leaves: leavingOf(target, context.catalog), said: uninstalledSaid({ name, target, fallback, kept }) };
}

function uninstalledSaid({ name, target, fallback, kept }: { name: string; target: Target; fallback: string; kept: [string, unknown][] }): string {
  const { plugin, place } = target;
  const whole = plugin.concern === "messaging" ? `, and the whole messaging key goes with it (its summary and milestones too; ${place.file}.bak holds it)` : "";
  return `uninstalled ${name}: the ${CONCERN_LABEL[plugin.concern]} falls back to its default, ${fallback}${kept.length === 0 ? "" : `, keeping ${kept.map(([setting, value]) => `${setting}: ${JSON.stringify(value)}`).join(", ")}, which is the ${CONCERN_LABEL[plugin.concern]}'s and not ${name}'s`}${whole}`;
}

/**
 * The settings the place holds that are its concern's (`required`), which stay when the plugin goes.
 * They are the machine's, not the plugin's, so they outlive the plugin and are written back when a block is dropped.
 * @param target the plugin and the place it is configured in
 * @param target.plugin the plugin
 * @param target.report the place as the reader found it
 */
function concernSettingsKept({ plugin, report }: Target): [string, unknown][] {
  const block = blockOf(plugin.concern);
  if (block === null) return [];
  const own = concernSettingsOf(block);
  return heldSettings(report).filter(([name]) => own.includes(name));
}

/** Core's own keys that the `messaging` of `report` holds when `plugin` is a messaging plugin, which a replaced provider leaves behind; `uninstall` removes the whole key, so it keeps none. */
function coreMessagingKept({ plugin, report }: Target): [string, unknown][] {
  return plugin.concern === "messaging" ? heldSettings(report).filter(([name]) => CORE_MESSAGING_SETTINGS.includes(name)) : [];
}

/**
 * The settings a plugin's block holds, one `key: value` line each, for the keys named (all it declares when none): a value as JSON, and never the contents of a key file.
 * @param name the plugin whose settings are read
 * @param keys the keys to read; none reads all the plugin declares
 * @param context the plan's context
 */
export function configLines(name: string, keys: readonly string[], context: PlanContext): readonly string[] {
  const target = targetOf(name, context);
  refuseUnlessInstalled(target);
  const declared = takenSettings(target.plugin);
  const unknown = keys.find((key) => !declared.includes(key));
  if (unknown !== undefined) refuse(`${unknown} is not a setting of ${name}: its settings are ${declared.join(", ") || "none"}`);
  return (keys.length === 0 ? declared : keys).map((key) => {
    const { value } = target.report.settings[key] ?? { value: undefined };
    return `${keyOf(target.place, key)}: ${value === undefined ? "not set" : JSON.stringify(value)}`;
  });
}

/**
 * Sets and removes settings of an installed plugin's block. The reader refuses a setting the plugin does not declare, and a value it does not accept, by name.
 * @param name the plugin whose settings change
 * @param options what to change: the `key=value` settings to set, and the keys to remove
 * @param options.sets the `key=value` settings to set
 * @param options.unsets the keys to remove
 * @param context the plan's context
 */
export function planConfig(name: string, options: Readonly<{ sets: readonly string[]; unsets: readonly string[] }>, context: PlanContext): Plan {
  const target = targetOf(name, context);
  refuseWhileAliased(target, context.providers);
  refuseUnlessInstalled(target);
  const removals: Change[] = options.unsets.map((setting) => ({ key: keyOf(target.place, setting), remove: true }));
  const changes = [...settingChanges(target.place, options.sets), ...removals];
  if (changes.length === 0) return refuse("name a setting to set (key=value) or to remove (--unset key)");
  return { changes, file: target.place.file, said: `changed ${name}'s settings${isActive(target.report) ? "" : " (it is disabled, so they apply when it is enabled)"}` };
}
