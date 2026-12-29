/** module: the settings a block's plugin declares beyond those core reads by name */
import type { Catalog } from "../../../plugins/manifest.types.ts";
import { blockSettings, pluginNamed } from "../../../plugins/registry.ts";
import type { OwnSettingsInputs } from "../providers.types.ts";
import { ownOf, plain } from "../setting-reads.ts";
import type { Setting } from "../setting-reads.types.ts";

/** The tracker's settings that core reads by name, each with its old key. */
const READ_BY_NAME = new Set(["key", "connectors", "workingState", "plannedState", "takenStates"]);

/**
 * The settings a plugin declares beyond those its block reads by name: each at its own key in the block, so the plugin is given them (a plugin's `create` reads only its block).
 * @param options the plugin and its block
 * @param options.block the block the plugin is named in
 * @param options.value the block's value, as the file holds it
 * @param options.provider the plugin's name
 * @param catalog the registry the plugin is looked up in
 */
export function ownSettingsOf({ block, value, provider }: OwnSettingsInputs, catalog: Catalog): Record<string, Setting> {
  const declared = blockSettings(pluginNamed(catalog, provider) ?? { settings: {} }).filter((name) => !READ_BY_NAME.has(name));
  return Object.fromEntries(declared.map((name) => [name, plain(ownOf(value, block, name), `tickets.providers.${block}.${name}`)]));
}
