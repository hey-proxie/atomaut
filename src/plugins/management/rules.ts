// @ts-check
import { type Concern, CONCERN_LABEL, REQUIRED_CONCERNS } from "../concerns.ts";
import { doesReadConcernContract, unreadMajorRefusal } from "../contract-compatibility/version.ts";
import type { CatalogPlugin } from "../manifest.types.ts";

/**
 * Names as a refusal lists them: each in double quotes, separated by commas.
 * @param names the names to list, in order
 */
export const quoted = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(", ");

/**
 * The sentence that says `plugin` is the only one of its concern that may be enabled, so it may not be disabled or uninstalled: null for a concern that may have none.
 * @param concern the concern the plugin implements
 * @param plugin the plugin's name
 */
export function onlyOneSentence(concern: Concern, plugin: string): string | null {
  if (!REQUIRED_CONCERNS.includes(concern)) return null;
  const label = CONCERN_LABEL[concern];
  return `${plugin} is the only ${label}, and exactly one ${label} must be enabled`;
}

/**
 * Why a plugin of the catalog may not be enabled on this host: its contract major is not one this atomaut reads.
 * @param plugin the catalog entry to check
 */
export function enableRefusal(plugin: CatalogPlugin): string | null {
  return doesReadConcernContract(plugin.concern, plugin.contract) ? null : unreadMajorRefusal(plugin.name, plugin.concern, { version: plugin.contract });
}

/**
 * Why a fake may not be installed or enabled on a host: it is an in-memory implementation for core's tests, and has no code to run. Null for any other plugin.
 * @param plugin the catalog entry to check
 */
export function fakeRefusal(plugin: CatalogPlugin): string | null {
  return plugin.where === "fake" ? `${plugin.name} is an in-memory ${CONCERN_LABEL[plugin.concern]} for core's tests: it runs no host, so it cannot be installed or enabled` : null;
}
