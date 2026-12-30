// @ts-check
/**
 * The registry reads `package.json` and never imports this file. IT IMPORTS CORE'S TYPES ONLY (ADR 0001): the key is read, and Linear asked, through `dependencies`, so core's tests and the contract suite run it without the Keychain or the network.
 */
import type { TicketSource } from "../../src/plugins/contracts/tracker.types.ts";
import type { PluginDependencies } from "../../src/plugins/manifest/dependencies.types.ts";
import type { PluginCheck } from "../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";
import { keyCheck, keyOf, mcpCheck, trackerRows } from "./checks.ts";
import { callsCheck } from "./checks/calls-check.ts";
import { ticketLabelOf } from "./checks/ticket-label.ts";
import { keySource } from "./key.ts";
import { linearSource } from "./linear.ts";

export { ticketLabelOf } from "./checks/ticket-label.ts";
export { ONBOARD_STEPS as onboardSteps } from "./onboard.ts";

/**
 * The Linear source for a tracker block: the key is read once, from where `key` says, and sent only to Linear. REFUSES a `key` of the wrong shape, and a key that cannot be read, by name.
 * @param settings the plugin's block from the project's settings, with its `key`
 * @param dependencies what core gives the plugin: fetch, log, pick, outside and the state dir, among others
 */
export const create = (settings: PluginSettings, dependencies: PluginDependencies): Required<TicketSource> =>
  linearSource({ key: keyOf(keySource(settings.key), dependencies), fetch: dependencies.freshFetch ?? dependencies.fetch, ...(dependencies.outside !== undefined && { outside: dependencies.outside }), pick: dependencies.pick, stateDir: dependencies.recordCalls === true ? dependencies.stateDir : "", log: dependencies.log,
    ticketLabel: ticketLabelOf(settings) ?? undefined });

/**
 * The rows doctor shows for the plugin: the key is readable, Linear's MCP is connected, the board's calls to Linear mostly succeed, and the team a ticket is filed in has the states the settings name, the label
 * `file_ticket` files with and the epic of the board's own tickets. Without the label row, an unset label would make `file_ticket` refuse every call and nothing would say so.
 * @param settings the plugin's block from the project's settings
 * @param dependencies what core gives the plugin
 */
export const doctorChecks = async (settings: PluginSettings, dependencies: PluginDependencies): Promise<readonly PluginCheck[]> =>
  [keyCheck(settings, dependencies), mcpCheck(dependencies), callsCheck(dependencies), ...(await trackerRows(settings, dependencies))];
