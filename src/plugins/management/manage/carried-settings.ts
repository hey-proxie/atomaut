/** Which settings of a block are a plugin's to take with it, and which are the concern's or core's and stay. */

import { CORE_MESSAGING_SETTINGS } from "../../../messaging/config/key.ts";
import { concernSettingsOf } from "../../../ticket-mode/providers/providers.ts";
import { blockOf } from "../../concerns.ts";
import type { CatalogPlugin } from "../../manifest.types.ts";
import { blockSettings } from "../../registry.ts";
import type { Target } from "../manage.types.ts";
import { heldSettings } from "./target.ts";

/** What a switch to `plugin` carries over: what it takes, and, for messaging, core's own keys of the project's `messaging`, which are no provider's (HEY-70). */
export function carriedSettings(plugin: CatalogPlugin): string[] {
  return [...takenSettings(plugin), ...(plugin.concern === "messaging" ? CORE_MESSAGING_SETTINGS : [])];
}

/**
 * The settings a plugin's block takes: its own, and its concern's (the reviewer's `required`), which belong to the machine and move with the block from one plugin to another.
 * @param plugin the plugin whose block is written
 */
export function takenSettings(plugin: CatalogPlugin): string[] {
  const block = blockOf(plugin.concern);
  return [...blockSettings(plugin), ...(block === null ? [] : concernSettingsOf(block))];
}

/**
 * The settings the place holds that are its concern's (`required`), which stay when the plugin goes.
 * They are the machine's, not the plugin's, so they outlive the plugin and are written back when a block is dropped.
 * @param target the plugin and the place it is configured in
 * @param target.plugin the plugin
 * @param target.report the place as the reader found it
 */
export function concernSettingsKept({ plugin, report }: Target): [string, unknown][] {
  const block = blockOf(plugin.concern);
  if (block === null) return [];
  const own = concernSettingsOf(block);
  return heldSettings(report).filter(([name]) => own.includes(name));
}

/** Core's own keys that the `messaging` of `report` holds when `plugin` is a messaging plugin, which a replaced provider leaves behind; `uninstall` removes the whole key, so it keeps none. */
export function coreMessagingKept({ plugin, report }: Target): [string, unknown][] {
  return plugin.concern === "messaging" ? heldSettings(report).filter(([name]) => CORE_MESSAGING_SETTINGS.includes(name)) : [];
}
