/** The command a person pastes to install a plugin. */

import { singleQuoted } from "../../../lib/text/single-quoted.ts";
import type { BlockReport } from "../../../ticket-mode/providers/setting-reads.types.ts";
import type { CatalogPlugin } from "../../manifest.types.ts";
import { otherNamed } from "./target.ts";

/**
 * The command that installs `plugin` as the CLI accepts it, `report` being its concern's place: `--replace` over another plugin, and a `--set` of the suggested value for each
 * `atInstall` setting. A `placeholder` setting is set to its placeholder, which the person replaces (HEY-268), and a dangerous one among those set adds `--confirm`.
 * Each is quoted whole, so a `~` is stored as `~` and not as the home of whoever runs it, in a project.json others share.
 * @param plugin the plugin to install
 * @param report the place of the plugin's concern as the reader found it
 */
export function installCommandOf(plugin: CatalogPlugin, report: BlockReport): string {
  const replace = otherNamed(report, plugin.name) === null ? [] : ["--replace"];
  const printed = Object.entries(plugin.settings).flatMap(([setting, { atInstall, placeholder, edit }]) => {
    const value = atInstall ?? placeholder;
    return value === undefined ? [] : { word: singleQuoted(`${setting}=${value}`), dangerous: edit.editable && edit.dangerous !== undefined };
  });
  const confirm = printed.some(({ dangerous }) => dangerous) ? ["--confirm"] : [];
  return ["atomaut plugin install", plugin.name, ...replace, ...printed.flatMap(({ word }) => ["--set", word]), ...confirm].join(" ");
}
