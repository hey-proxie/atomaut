/** The plugin a command names, the place it is configured in and what that place holds. */

import type { BlockReport } from "../../../ticket-mode/providers/setting-reads.types.ts";
import type { ProviderBlock } from "../../concerns.ts";
import { blockOf } from "../../concerns.ts";
import { pluginNamed } from "../../registry.ts";
import type { Place, PlanContext, Target } from "../manage.types.ts";
import { messagingPlaceOf } from "../view.ts";
import type { MessagingState } from "../view.types.ts";
import { refuse } from "./refusal.ts";

const placeOf = (block: ProviderBlock): Place => ({ file: "host.json", block: `tickets.providers.${block}` });

export const keyOf = (place: Place, setting?: string): string => (setting === undefined ? place.block : `${place.block}.${setting}`);

/**
 * Whether the place names this plugin, whether or not it is enabled: the plugin is installed.
 * @param target the plugin, the place it is configured in and that place as the reader found it
 * @param target.plugin the plugin
 * @param target.report the place as the reader found it
 */
export const isInstalled = ({ plugin, report }: Target): boolean => report.from === "block" && report.provider === plugin.name;

/**
 * The settings the place holds, by name: what the file holds, and not what a setting defaults to.
 * @param report the place as the reader found it
 */
export const heldSettings = (report: BlockReport): [string, unknown][] => Object.entries(report.settings).filter(([, setting]) => setting.value !== undefined).map(([name, setting]) => [name, setting.value]);

/** The plugin other than `name` that the place in `report` runs on, named by a block or by its default, which an install of `name` has to replace. */
export const otherNamed = (report: BlockReport, name: string): string | null => (report.provider === "none" || report.provider === name ? null : report.provider);

/**
 * The plugin named, the place it is configured in and that place as the reader found it; refused by name for a plugin the registry does not hold.
 * Messaging is no block of the host file: its place is the project's `messaging` key, or a ticket-only host's `tickets.messaging`, written through the same path the Settings page uses.
 * @param name the plugin's name
 * @param context the plan's context
 * @param context.providers the blocks of the host file as the reader found them
 * @param context.catalog the plugins the registry holds
 * @param context.messaging the messaging state as the reader found it
 */
export function targetOf(name: string, { providers, catalog, messaging }: PlanContext): Target {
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
