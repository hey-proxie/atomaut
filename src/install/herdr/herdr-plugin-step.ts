/**
 * The command that installs a herdr plugin at one release, for `herdr-upkeep.ts`, which exports it on: the plugin's own install action where a plugin is only repaired, `herdr plugin install` otherwise
 * (HEY-78). An install that did not take is not run again for the same release, because each `herdr plugin install` leaves a locked copy of hundreds of megabytes.
 * @module
 */
import { join } from "node:path";

import type { InstallSeams, InstallStep, PluginInstallTarget } from "./herdr-plugin-step.types.ts";
import type { PluginFailure } from "./herdr-status.types.ts";

/** The web UI's own install step, as its `herdr-plugin.toml` runs it: it downloads the signed release into the plugin's folder, and leaves no new copy of the plugin. */
const PLUGIN_ACTION_ARGS = ["scripts/with-bun.sh", "scripts/plugin-launch.ts", "install"] as const;

/** The command a repair by the plugin's own install step is said and recorded with. */
export const PLUGIN_INSTALL_ACTION = `sh ${PLUGIN_ACTION_ARGS.join(" ")}`;

const HERDR_PLUGIN_INSTALL = "herdr plugin install ";

/**
 * The command that installs the plugin `repo` at the release `tag`.
 * @param repository the plugin's repository, as `owner/repo`
 * @param tag the release tag to install
 */
export const pluginInstallCommand = (repository: string, tag: string): string => `${HERDR_PLUGIN_INSTALL}${repository} --ref ${tag} -y`;

/** Whether `command`, a step upkeep records, installs a plugin. */
export const isInstallCommand = (command: string): boolean => command === PLUGIN_INSTALL_ACTION || command.startsWith(HERDR_PLUGIN_INSTALL);

/** Whether `earlier`, the last run's record, is `command` failing at `tag`: an install that did not take is not run again for the same release. */
export const isInstallTried = (earlier: PluginFailure | undefined, command: string, tag: string): boolean => earlier?.command === command && earlier.tag === tag;

/**
 * The install of one plugin at one release. A repair of a plugin that carries its own install step runs that step in its folder. A move to another release, and a repair of a plugin without the step (its
 * folder is gone, or its release is from before the step), is `herdr plugin install`.
 * @param seams what runs herdr and the step, and looks for the step
 * @param plugin the plugin's `repo`, the release `tag`, and `repairRoot`: the folder of the plugin when it is on that release and only has to be made whole, else null
 */
export function installStep(seams: InstallSeams, plugin: PluginInstallTarget): InstallStep {
  const { repo, tag, repairRoot } = plugin;
  if (repairRoot !== null && seams.exists(join(repairRoot, PLUGIN_ACTION_ARGS[1]))) {
    return { command: PLUGIN_INSTALL_ACTION, run: (environment) => seams.pluginAction(repairRoot, PLUGIN_ACTION_ARGS, environment), speaker: "it", folder: ` in ${repairRoot}` };
  }
  return { command: pluginInstallCommand(repo, tag), run: (environment) => seams.herdr(["plugin", "install", repo, "--ref", tag, "-y"], environment), speaker: "herdr", folder: "" };
}
