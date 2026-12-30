/** module: the `tracker` provider block, and the old keys that stand for its settings */
import type { Catalog } from "../../../plugins/manifest.types.ts";
import { blockSettings, isTrackerConnector, pluginNamed } from "../../../plugins/registry.ts";
import { isObject, providerOf } from "../provider-naming.ts";
import type { ReadInputs, TrackerKeyInputs } from "../providers.types.ts";
import { choose, defaultNamed, found, isSameList, ownOf, plain, reportOf, sourceOf } from "../setting-reads.ts";
import type { BlockReport, Found, Setting } from "../setting-reads.types.ts";
import { ownSettingsOf } from "./own-settings.ts";

/**
 * The tracker block: its plugin, and its settings read from the block, or from the old keys under `tickets`.
 * @param options the inputs of the read
 * @param options.block the `tracker` block, as the file holds it
 * @param options.tickets the host file's tickets
 * @param options.read the old keys read so far, which this read adds to
 * @param options.catalog the registry the plugins are named in
 */
export function trackerOf({ block, tickets, read, catalog }: ReadInputs): BlockReport {
  const provider = providerOf("tracker", block, catalog) ?? defaultNamed("tracker");
  const own = (name: string) => ownOf(block, "tracker", name);
  return reportOf(provider, {
    ...trackerKeyOf({ provider, own, tickets, read, catalog }),
    connectors: choose({ own: own("connectors"), alias: connectorsAliasOf(tickets, catalog), newAt: "tickets.providers.tracker.connectors", same: isSameList }, read),
    workingState: choose({ own: own("workingState"), alias: found(tickets.workingState, "tickets.workingState"), newAt: "tickets.providers.tracker.workingState" }, read),
    plannedState: choose({ own: own("plannedState"), alias: plannerStateOf(tickets), newAt: "tickets.providers.tracker.plannedState" }, read),
    takenStates: plain(own("takenStates"), "tickets.providers.tracker.takenStates"),
    ...ownSettingsOf({ block: "tracker", value: block, provider: provider.provider }, catalog),
  }, sourceOf(block, read));
}

/**
 * `key`, and its old key `tickets.linearKey`, are read only for a tracker that declares `key` (Linear). Another keeps its secret under its own name (GitHub
 * Issues' `token`), so a host moved from Linear that still holds `tickets.linearKey` is not offered a move of it into a block that refuses `key` (A11-447).
 * @param options the inputs of the setting
 * @param options.provider the plugin the tracker names
 * @param options.own reads a setting of the tracker block by name
 * @param options.tickets the host file's tickets
 * @param options.read the old keys read so far, which this adds to
 * @param options.catalog the registry the plugins are named in
 */
function trackerKeyOf({ provider, own, tickets, read, catalog }: TrackerKeyInputs): Record<string, Setting> {
  const declaresKey = blockSettings(pluginNamed(catalog, provider.provider) ?? { settings: {} }).includes("key");
  if (!declaresKey) return {};
  return { key: choose({ own: own("key"), alias: found(tickets.linearKey, "tickets.linearKey"), newAt: "tickets.providers.tracker.key" }, read) };
}

/**
 * The old `tickets.connectors` patterns that name a tracker connector, read as the alias of the tracker's `connectors` when there are any.
 * @param tickets the host file's tickets
 * @param catalog the registry the connectors are looked up in
 */
function connectorsAliasOf(tickets: Record<string, unknown>, catalog: Catalog): Found | undefined {
  const trackers = Array.isArray(tickets.connectors) ? tickets.connectors.filter((pattern) => isTrackerConnector(catalog, pattern)) : [];
  return trackers.length > 0 ? found(trackers, "tickets.connectors") : undefined;
}

/**
 * The old `tickets.planner.state`, read as the alias of the tracker's `plannedState`.
 * @param tickets the host file's tickets
 */
function plannerStateOf(tickets: Record<string, unknown>): Found | undefined {
  return found(isObject(tickets.planner) ? tickets.planner.state : undefined, "tickets.planner.state");
}
