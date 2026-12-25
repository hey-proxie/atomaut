// @ts-check
/**
 * The registry reads `package.json` and never imports this file. IT IMPORTS CORE'S TYPES ONLY (ADR 0001): the key is read, and Linear asked, through `deps`, so core's tests and the contract suite run it without the Keychain or the network.
 */
import type { PluginSettings } from "../../src/plugins/manifest.types.ts";
import type { PluginDeps } from "../../src/plugins/manifest.types.ts";
import type { PluginCheck } from "../../src/plugins/manifest.types.ts";
import type { TicketSource } from "../../src/plugins/contracts/tracker.types.ts";
import { callsCheck, keyCheck, keyOf, mcpCheck, ticketLabelOf, trackerRows } from "./checks.ts";
import { keySource } from "./key.ts";
import { linearSource } from "./linear.ts";
import { ONBOARD_STEPS } from "./onboard.ts";

export { ticketLabelOf };

/**
 * The Linear source for a tracker block: the key is read once, from where `key` says, and sent only to Linear. REFUSES a `key` of the wrong shape, and a key that cannot be read, by name.
 * @param settings the plugin's block from the project's settings, with its `key`
 * @param deps what core gives the plugin: fetch, log, pick, outside and the state dir, among others
 */
export const create = (settings: PluginSettings, deps: PluginDeps): TicketSource =>
  linearSource({ key: keyOf(keySource(settings.key), deps), fetch: deps.freshFetch ?? deps.fetch, ...(deps.outside === undefined ? {} : { outside: deps.outside }), pick: deps.pick, stateDir: deps.recordCalls === true ? deps.stateDir : "", log: deps.log,
    ticketLabel: ticketLabelOf(settings) });

/**
 * The rows doctor shows for the plugin: the key is readable, Linear's MCP is connected, the board's calls to Linear mostly succeed, and the team a ticket is filed in has the states the settings name, the label
 * `file_ticket` files with and the epic of the board's own tickets. Without the label row, an unset label would make `file_ticket` refuse every call and nothing would say so.
 * @param settings the plugin's block from the project's settings
 * @param deps what core gives the plugin
 */
export const doctorChecks = async (settings: PluginSettings, deps: PluginDeps): Promise<readonly PluginCheck[]> =>
  [keyCheck(settings, deps), mcpCheck(deps), callsCheck(deps), ...(await trackerRows(settings, deps))];

export const onboardSteps = ONBOARD_STEPS;
