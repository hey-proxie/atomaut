// @ts-check
import { DEFAULT_PROVIDER, isActive } from "../../ticket-mode/providers/providers.ts";
import type { Providers } from "../../ticket-mode/providers/providers.types.ts";
import type { Change } from "../../ticket-mode/settings-view/settings-edit.types.ts";
import type { Concern } from "../concerns.ts";
import { blockOf, CONCERN_LABEL } from "../concerns.ts";
import type { ConfigOptions, GivenSettings, InstallOptions, Plan, PlanContext, ReplacementOf, Target, UninstalledSaid } from "./manage.types.ts";
import { carriedSettings, concernSettingsKept, coreMessagingKept, takenSettings } from "./manage/carried-settings.ts";
import { leavingOf } from "./manage/leaving.ts";
import { refuse } from "./manage/refusal.ts";
import { refuseFake, refuseUnlessInstalled, refuseWhileAliased } from "./manage/refusals.ts";
import { givenChanges, refuseUneditedPlaceholders, settingChanges } from "./manage/setting-changes.ts";
import { planSwitch } from "./manage/switch.ts";
import { heldSettings, isInstalled, keyOf, otherNamed, targetOf } from "./manage/target.ts";
import { onlyOneSentence } from "./rules.ts";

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
export function planInstall(name: string, options: InstallOptions, context: PlanContext): Plan {
  const target = targetOf(name, context);
  const { plugin, place } = target;
  refuseBeforeInstall(target, context.providers);
  const replaced = otherNamed(target.report, plugin.name);
  if (replaced !== null && !options.replace) refuseUnreplaced(target, name, replaced);
  const [dropped, concernKept] = replacedChanges(target, replaced);
  refuseUneditedPlaceholders(plugin, options.sets);
  const changes: Change[] = [...dropped, { key: keyOf(place, "provider"), value: plugin.name }, { key: keyOf(place, "enabled"), value: true }, ...concernKept, ...settingChanges(place, options.sets), ...givenChanges(place, options.given ?? {})];
  const said = replaced === null ? `installed ${name} as the ${CONCERN_LABEL[plugin.concern]}` : `installed ${name} as the ${CONCERN_LABEL[plugin.concern]}, replacing ${replaced}`;
  return { changes, said, file: place.file, ...(replaced !== null && { leaves: leavingOf(target, context.catalog) }) };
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

/**
 * The plugin that installing `name` replaces on the page, and the settings of it that do not carry over to `name` and the switch drops, or null when it replaces none: the words of the
 * confirmation the page asks before it installs.
 * @param name the plugin the page installs
 * @param context the plan's context
 */
export function replacementOf(name: string, context: PlanContext): ReplacementOf | null {
  const { plugin, report } = targetOf(name, context);
  if (report.provider === "none" || report.provider === name || report.from !== "block") return null;
  const declared = carriedSettings(plugin);
  return { replaced: report.provider, dropped: heldSettings(report).map(([setting]) => setting).filter((setting) => !declared.includes(setting)) };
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
  const fallback = fallbackOf(plugin.concern);
  const kept = concernSettingsKept(target);
  const changes: Change[] = [{ key: keyOf(place), remove: true }, ...(kept.length === 0 ? [] : [{ key: keyOf(place, "provider"), value: fallback }, ...kept.map(([setting, value]): Change => ({ key: keyOf(place, setting), value }))])];
  return { changes, file: place.file, leaves: leavingOf(target, context.catalog), said: uninstalledSaid({ name, target, fallback, kept }) };
}

/**
 * The provider a concern takes with no block: none for messaging, which has no block.
 * @param concern the concern whose plugin goes
 */
function fallbackOf(concern: Concern): string {
  const block = blockOf(concern);
  return block === null ? "none" : DEFAULT_PROVIDER[block];
}

function uninstalledSaid({ name, target, fallback, kept }: UninstalledSaid): string {
  const { plugin, place } = target;
  const whole = plugin.concern === "messaging" ? `, and the whole messaging key goes with it (its summary and milestones too; ${place.file}.bak holds it)` : "";
  return `uninstalled ${name}: the ${CONCERN_LABEL[plugin.concern]} falls back to its default, ${fallback}${kept.length === 0 ? "" : `, keeping ${kept.map(([setting, value]) => `${setting}: ${JSON.stringify(value)}`).join(", ")}, which is the ${CONCERN_LABEL[plugin.concern]}'s and not ${name}'s`}${whole}`;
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
export function planConfig(name: string, options: ConfigOptions, context: PlanContext): Plan {
  const target = targetOf(name, context);
  refuseWhileAliased(target, context.providers);
  refuseUnlessInstalled(target);
  const removals: Change[] = options.unsets.map((setting) => ({ key: keyOf(target.place, setting), remove: true }));
  const changes = [...settingChanges(target.place, options.sets), ...removals];
  if (changes.length === 0) return refuse("name a setting to set (key=value) or to remove (--unset key)");
  return { changes, file: target.place.file, said: `changed ${name}'s settings${isActive(target.report) ? "" : " (it is disabled, so they apply when it is enabled)"}` };
}
