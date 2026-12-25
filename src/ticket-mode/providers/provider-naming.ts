/**
 * Which plugin each provider block names: the block's `provider` read against the catalog, whether it is `enabled`, and the refusals of a block that names
 * a plugin it may not, or sets a setting its plugin does not declare.
 */
import { CONCERN_OF_BLOCK, type ProviderBlock } from "../../plugins/concerns.ts";
import type { Catalog } from "../../plugins/manifest.types.ts";
import { blockSettings, pluginNamed, pluginsOfConcern } from "../../plugins/registry.ts";
import { enableRefusal, onlyOneSentence, quoted } from "../../plugins/rules.ts";
import { TicketSettingsRefusal } from "../settings/settings-refusal.ts";

/** The provider a block with no block of its own, and no alias, is: what a machine with no `tickets.providers` runs today. */
export const DEFAULT_PROVIDER: Readonly<Record<ProviderBlock, string>> = {
  tracker: "linear",
  codeHost: "github",
  publish: "none",
  reviewer: "none",
  exposure: "local",
};

/**
 * The settings of a block that are CORE'S, valid under any provider of its concern, `none` included: the concern's own, not a plugin's (A11-161). The reviewer block's `required` says whether
 * this machine's pull requests wait for the reviewer, and a machine with no reviewer plugin still holds it. The publisher block's `when` says at which point this machine's runs can be published,
 * which is how its people work and not how a plugin posts.
 */
const CONCERN_SETTINGS: Readonly<Partial<Record<ProviderBlock, readonly string[]>>> = { reviewer: ["required"], publish: ["when"] };

/**
 * The settings of a block that are its concern's, valid under any plugin of it and under `none`: the reviewer's `required` and the publisher's `when`.
 * @param block the block's name
 */
export const concernSettingsOf = (block: ProviderBlock): readonly string[] => CONCERN_SETTINGS[block] ?? [];

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The plugin a block names, and whether it is enabled. */
export type Named = Readonly<{ provider: string; enabled: boolean }>;

/**
 * A block's plugin, refused by name unless the block is an object that names a plugin of its concern (or `none`, for a publisher or reviewer), that a refused package
 * is not, that this atomaut may enable (its contract major is read, and core is not pinned to another), and takes no setting it does not declare. Absent is
 * undefined, so the caller says whether the default or an alias applies.
 * @param block the block's name
 * @param value the block's value as the file holds it
 * @param catalog the registry the plugin is named in
 */
export function providerOf(block: ProviderBlock, value: unknown, catalog: Catalog): Named | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value)) throw notAnObject(`tickets.providers.${block}`, block, value);
  const provider = providerNameOf(block, value, catalog);
  const enabled = enabledOf(block, value, provider);
  refuseEnabledPlugin({ block, provider, enabled, catalog });
  refuseUndeclaredKeys({ block, value, provider, allowed: declaredSettings(block, provider, catalog), at: `tickets.providers.${block}` });
  return { provider, enabled };
}

/**
 * The plugin a block names, refused by name when it names none, or one that is neither of its concern nor one the catalog holds for it.
 * @param block the block's name
 * @param value the block's object
 * @param catalog the registry the plugin is named in
 */
function providerNameOf(block: ProviderBlock, value: Record<string, unknown>, catalog: Catalog): string {
  const names = choosable(block, catalog);
  if (value.provider === undefined) throw missingProvider(`tickets.providers.${block}.provider`, names);
  const { provider } = value;
  if (typeof provider !== "string") throw unusableProvider(block, provider, catalog);
  const plugin = pluginNamed(catalog, provider);
  if (!names.includes(provider) && plugin?.concern !== CONCERN_OF_BLOCK[block]) throw unusableProvider(block, provider, catalog);
  return provider;
}

/**
 * Refuse the plugin a block names when the block enables it and the loader would refuse that plugin.
 * @param options the block, the plugin it names, whether it is enabled and the registry
 * @param options.block the block's name
 * @param options.provider the plugin the block names
 * @param options.enabled whether the block is enabled
 * @param options.catalog the registry the plugin is named in
 */
function refuseEnabledPlugin({ block, provider, enabled, catalog }: { block: ProviderBlock; provider: string; enabled: boolean; catalog: Catalog }): void {
  const plugin = pluginNamed(catalog, provider);
  const refusal = enabled && plugin !== undefined ? enableRefusal(plugin) : null;
  if (refusal !== null) throw new TicketSettingsRefusal(`tickets.providers.${block}.provider`, `is refused: ${refusal}`);
}

/**
 * The refusal for a block that is not an object naming a plugin.
 * @param at where the block is named in the host file
 * @param block the block's name, whose default plugin the refusal names
 * @param value the block's value, which is not an object
 */
function notAnObject(at: string, block: ProviderBlock, value: unknown): TicketSettingsRefusal {
  return new TicketSettingsRefusal(at, `must be an object with a provider, such as { "provider": "${DEFAULT_PROVIDER[block]}" }, not ${JSON.stringify(value)}`);
}

/**
 * The refusal for a block that names no plugin.
 * @param at where the block's `provider` is named in the host file
 * @param names the plugins the block may name, as the refusal lists them
 */
function missingProvider(at: string, names: string[]): TicketSettingsRefusal {
  return new TicketSettingsRefusal(at, `is required: name the block's provider, one of ${quoted(names)}, as onboard does`);
}

/**
 * The refusal for a provider the block names that it may not name: one the catalog refuses by name, or none of the block's concern's.
 * @param block the block whose `provider` is refused
 * @param provider the provider the block names, which may not even be a string
 * @param catalog the registry the provider is looked up in
 */
function unusableProvider(block: ProviderBlock, provider: unknown, catalog: Catalog): TicketSettingsRefusal {
  const at = `tickets.providers.${block}.provider`;
  const refused = catalog.refusals.find(({ plugin: refusedName }) => refusedName === provider);
  return refused === undefined
    ? new TicketSettingsRefusal(at, `must be one of ${quoted(choosable(block, catalog))}, not ${JSON.stringify(provider)}`)
    : new TicketSettingsRefusal(at, `names a plugin that was refused: ${refused.why}`);
}

/** Where a block's keys are checked against the plugin's declared settings: the block, its object, the plugin it names, the settings it declares, and where the block is named. */
type UndeclaredKeys = Readonly<{ block: ProviderBlock; value: Record<string, unknown>; provider: string; allowed: string[]; at: string }>;

/**
 * Refuse by name each key of the block that is neither `provider`, `enabled` nor a setting the plugin declares.
 * @param block the block, its object, the plugin it names, the plugin's settings and where the block is named
 * @param block.block the block's name, named by a `none` plugin's refusal of a stray key
 * @param block.value `value` -- the block's object, whose keys are checked
 * @param block.provider `provider` -- the plugin the block names
 * @param block.allowed `allowed` -- the settings the plugin declares
 * @param block.at `at` -- where the block is named in the host file
 */
function refuseUndeclaredKeys({ block, value, provider, allowed, at }: UndeclaredKeys): void {
  for (const key of Object.keys(value)) {
    if (key !== "provider" && key !== "enabled" && !allowed.includes(key)) {
      throw new TicketSettingsRefusal(`${at}.${key}`, `is not a setting of ${provider === "none" ? block : provider}: its settings are ${["provider", "enabled", ...allowed].join(", ")}`);
    }
  }
}

/**
 * `enabled` of a block: absent is true, anything but true or false is refused by name, and the tracker and the code host may not be disabled.
 * @param block the block's name
 * @param value the block's object
 * @param provider the plugin the block names
 */
function enabledOf(block: ProviderBlock, value: Record<string, unknown>, provider: string): boolean {
  const at = `tickets.providers.${block}.enabled`;
  if (value.enabled === undefined) return true;
  if (typeof value.enabled !== "boolean") throw new TicketSettingsRefusal(at, `must be true or false, not ${JSON.stringify(value.enabled)}`);
  const only = value.enabled ? null : onlyOneSentence(CONCERN_OF_BLOCK[block], provider);
  if (only !== null) throw new TicketSettingsRefusal(at, `is false, but ${only}: leave it enabled`);
  return value.enabled;
}

/**
 * The settings a plugin takes besides `provider` and `enabled`: its own, and its concern's (`CONCERN_SETTINGS`). `none` takes the union of its concern's plugins', so a stray one is refused as not applying (`publishOf`), not as unknown.
 * @param block the block's name
 * @param provider the plugin the block names
 * @param catalog the registry the plugin is looked up in
 */
function declaredSettings(block: ProviderBlock, provider: string, catalog: Catalog): string[] {
  const own = provider !== "none" ? blockSettings(pluginNamed(catalog, provider) ?? { settings: {} })
    : [...new Set(pluginsOfConcern(catalog, CONCERN_OF_BLOCK[block]).flatMap((plugin) => blockSettings(plugin)))];
  return [...own, ...concernSettingsOf(block)];
}

/**
 * The plugins a block may name, as the refusal lists them: the catalog's plugins of its concern, never a fake (it runs no host), and `none` where a concern may have no plugin.
 * @param block the block's name
 * @param catalog the registry the plugins are looked up in
 */
export function choosable(block: ProviderBlock, catalog: Catalog): string[] {
  const concern = CONCERN_OF_BLOCK[block];
  const names = pluginsOfConcern(catalog, concern).filter(({ where }) => where !== "fake").map(({ name }) => name);
  return concern === "publisher" || concern === "reviewer" ? [...names, "none"] : names;
}
