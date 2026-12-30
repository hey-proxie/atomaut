/** The switch of a place from the plugin it names to another of the same concern. */

import type { Change } from "../../../ticket-mode/settings-view/settings-edit.types.ts";
import { CONCERN_LABEL } from "../../concerns.ts";
import type { GivenSettings, Plan, PlanContext, Target } from "../manage.types.ts";
import { carriedSettings } from "./carried-settings.ts";
import { leavingOf } from "./leaving.ts";
import { givenChanges } from "./setting-changes.ts";
import { heldSettings, keyOf } from "./target.ts";

/**
 * Switches the place from the plugin it names to `plugin` of the same concern: the block is written again with the new plugin enabled, keeping each setting that carries over and
 * dropping the rest, which are the outgoing plugin's. A `terminal` that names the outgoing plugin's own machine is dropped too, once the CLI has asked the plugin for its name. `given` is written in the new block, and wins over a kept setting of its name.
 * @param target the plugin the place names, the place and its report, and the plugin to switch to
 * @param context the plan's context
 * @param given the settings written in the new block, by name
 */
export function planSwitch(target: Target, context: PlanContext, given: GivenSettings = {}): Plan {
  const { plugin, place, report } = target;
  const declared = carriedSettings(plugin);
  const held = heldSettings(report);
  const kept = held.filter(([name]) => declared.includes(name) && !Object.hasOwn(given, name));
  const dropped = held.filter(([name]) => !declared.includes(name)).map(([name]) => name);
  const changes: Change[] = [{ key: keyOf(place), remove: true }, { key: keyOf(place, "provider"), value: plugin.name }, { key: keyOf(place, "enabled"), value: true },
    ...kept.map(([name, value]): Change => ({ key: keyOf(place, name), value })), ...givenChanges(place, given)];
  const said = `switched the ${CONCERN_LABEL[plugin.concern]} from ${report.provider} to ${plugin.name}, keeping ${kept.length === 0 ? "no settings" : kept.map(([name]) => name).join(", ")}`
    + `${dropped.length === 0 ? "" : ` and dropping ${dropped.join(", ")}, which ${plugin.name} does not declare`}${Object.keys(given).length === 0 ? "" : `, and setting ${Object.keys(given).join(", ")}`}`;
  return { changes, said, file: place.file, leaves: leavingOf(target, context.catalog), ...ownTerminalOf(target, declared) };
}

function ownTerminalOf({ place, report }: Target, declared: string[]): Pick<Plan, "ownTerminal"> {
  const terminal = report.settings.terminal?.value;
  return typeof terminal === "string" && declared.includes("terminal") ? { ownTerminal: { key: keyOf(place, "terminal"), address: terminal } } : {};
}
