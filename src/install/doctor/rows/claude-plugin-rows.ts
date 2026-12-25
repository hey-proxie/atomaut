// @ts-check
/**
 * CHECK THE CLAUDE CODE PLUGINS AGAINST THE HOST'S KEYS (A11-140).
 */

import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";
import { ticketFolder } from "../../../ticket-mode/ticket-source/ticket-paths.ts";
import { hostFactsOf } from "../../../ticket-mode/plugin-settings/plugin-contract.ts";
import { failed, ok } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import type { PluginProblems } from "../../../ticket-mode/plugin-settings/plugins.types.ts";
import type { TicketSettings } from "../../../ticket-mode/settings/index.types.ts";

/** The contract mismatch's fix, as `preflight`'s: the board refuses a run while one stands. */
const CONTRACT_FIX = "fix what the row says: the board refuses a run while a mismatch stands";
const NOT_CHECKED = "not checked: Claude Code's install record cannot be read for it";

/**
 * The plugins as a worker's session gets them, asked once a run for both the plugin checks and the ticket writer's (A11-139). Null when the host file did not
 * parse or names no plugin, so the install record is not asked of a host with none to check.
 * @param settings the host's ticket settings, or null when its file did not parse
 * @param dependencies the doctor's dependencies, whose plugins read the install record
 */
export function pluginsOf(settings: TicketSettings | null, dependencies: DoctorDependencies): PluginProblems | null {
  if (settings === null || settings.plugins.length === 0) return null;
  return dependencies.plugins({ wanted: settings.plugins, folder: ticketFolder(settings, "<ticket>"), host: hostFactsOf(settings) });
}

/**
 * Each plugin `tickets.plugins` enables, as a worker's session gets it (A11-140): one check per entry, ok when it loads and its contract matches the host's
 * keys, else the sentence that names the mismatch. A contract row about a plugin that is not enabled belongs to no entry, so it is listed in `plugin contract`.
 * Nothing on a host file that did not parse or names no plugin, as `preflightChecks` says nothing on a host that names none. An unreadable record is not
 * checked and is no failure, since a run start is not refused by it either.
 * @param settings the host's ticket settings, or null when its file did not parse
 * @param plugins the plugins' load states and contract mismatches, or null when none were asked
 */
export function pluginChecks(settings: TicketSettings | null, plugins: PluginProblems | null): Check[] {
  if (settings === null || plugins === null) return [];
  const { states, rows } = plugins;
  const checks = states.plugins.map((state) => pluginCheck(state, rows));
  const unowned = rows.filter((row) => !settings.plugins.includes(row.plugin));
  return unowned.length === 0 ? checks : [...checks, failed("plugin contract", unowned.map((row) => row.why).join(" "), CONTRACT_FIX)];
}

function pluginCheck({ plugin, loads, why }: PluginProblems["states"]["plugins"][number], rows: PluginProblems["rows"]): Check {
  const name = `plugin ${plugin}`;
  if (loads === false && why !== null) return failed(name, why, fixOf(why));
  if (loads !== true) return ok(name, NOT_CHECKED);
  const mismatches = rows.filter((row) => row.plugin === plugin);
  return mismatches.length === 0 ? ok(name, "loads for a worker's session, and no contract mismatch")
    : failed(name, mismatches.map((row) => row.why).join(" "), CONTRACT_FIX);
}

/** The fix a `why` sentence ends with: what follows its last colon, since each one says what is wrong and then how to fix it (A11-140). */
export function fixOf(why: string): string {
  const colon = why.lastIndexOf(": ");
  return colon === -1 ? why : why.slice(colon + 2);
}
