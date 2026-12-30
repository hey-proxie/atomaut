/** The settings a command is given, as changes to the block. */

import { attempt } from "../../../lib/attempt.ts";
import type { Change } from "../../../ticket-mode/settings-view/settings-edit.types.ts";
import type { CatalogPlugin } from "../../manifest.types.ts";
import type { GivenSettings, Place } from "../manage.types.ts";
import { refuse } from "./refusal.ts";
import { keyOf } from "./target.ts";

export const givenChanges = (place: Place, given: GivenSettings): Change[] => Object.entries(given).map(([name, value]) => ({ key: keyOf(place, name), value }));

/** Refuses the printed install command pasted as it stands (HEY-268): a `--set` of `sets` still holding `plugin`'s placeholder. The reader would accept Slack's as `run`, since it names `{prs}` and `{dir}`. */
export function refuseUneditedPlaceholders(plugin: CatalogPlugin, sets: readonly string[]): void {
  const settings = sets.map(settingOf);
  for (const [name, value] of settings) {
    const placeholder = plugin.settings[name]?.placeholder;
    if (placeholder !== undefined && value === placeholder) refuse(`${name} still holds its placeholder: put your own value in place of \`${placeholder}\``);
  }
}

export function settingChanges(place: Place, sets: readonly string[]): Change[] {
  return sets.map(settingOf).map(([name, value]) => {
    if (name === "provider" || name === "enabled") return refuse(`${name} is not a setting to set here: \`atomaut plugin install\` names the plugin and \`enable\` and \`disable\` switch it`);
    return { key: keyOf(place, name), value };
  });
}

/**
 * A `key=value` setting, the value read as JSON where it is JSON (a number, a list, an object) and as text otherwise.
 * @param item the `key=value` text
 */
export function settingOf(item: string): readonly [string, unknown] {
  const at = item.indexOf("=");
  if (at <= 0) return refuse(`${JSON.stringify(item)} is not key=value`);
  const raw = item.slice(at + 1);
  const parsed = attempt((): unknown => JSON.parse(raw));
  return [item.slice(0, at), parsed.ok ? parsed.value : raw];
}
