/** The module of the plugin a change leaves, loaded to release what it put on this machine. */

import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { realPluginDependencies } from "../../active.ts";
import { doesReadConcernContract, unreadMajorRefusal } from "../../contract-compatibility/version.ts";
import { gateHelpers } from "../../handed-to-plugins/reviewing-gate.ts";
import type { CatalogPlugin } from "../../manifest.types.ts";
import type { PluginDependencies } from "../../manifest/dependencies.types.ts";
import type { PluginModule, PluginSettings } from "../../manifest/module.types.ts";
import type { MachineNamed, Outgoing, OutgoingMachine, ReleaseStep } from "../cli.types.ts";
import { PluginCommandRefusalError } from "../manage/refusal.ts";

/**
 * The plugin's module and implementation, loaded for this machine to release what it put there. A plugin whose code is not a bundled module has nothing to release.
 * A plugin with nothing to release holds nothing on the machine, so it is not built, since a messaging plugin would read its secret files for it.
 * A plugin whose settings it cannot be built from cannot say what it holds, so the change is refused with its words, not crashed.
 * @param plugin the plugin the change leaves
 * @param settings the settings the plugin's block holds
 * @param machine where the plugin runs, and how it is loaded
 * @param machine.stateDir the state directory of the command's host file
 * @param machine.importModule imports the plugin's entry module by its file URL
 */
export async function loadOutgoing(plugin: CatalogPlugin, settings: PluginSettings, { stateDir: stateDirectory, importModule = (url) => import(url) }: OutgoingMachine): Promise<Outgoing> {
  if (plugin.where !== "bundled" || plugin.dir === null || plugin.entry === null) return { machineName: null, release: () => ({ ok: true, detail: "" }) };
  if (!doesReadConcernContract(plugin.concern, plugin.contract)) throw new PluginCommandRefusalError(unreadMajorRefusal(plugin.name, plugin.concern, { version: plugin.contract }));
  const module = (await importModule(pathToFileURL(join(plugin.dir, plugin.entry)).href)) as PluginModule;
  const dependencies = realPluginDependencies({ reviewing: gateHelpers(), env: process.env, stateDir: stateDirectory, pick: "assigned" });
  const machineName = module.release === undefined ? null : await nameOfBuilt(module, settings, dependencies);
  return {
    machineName,
    restore: (released) => module.restore?.(settings, dependencies, released) ?? { ok: true, detail: "" },
    release: releaseOf(module, settings, dependencies),
  };
}

/**
 * The name the built plugin answers to on this machine, or null when it has none or cannot be built: its release then says why it cannot run.
 * @param module the plugin's loaded module
 * @param settings the settings the plugin's block holds
 * @param dependencies the dependencies the plugin is built with
 */
async function nameOfBuilt(module: PluginModule, settings: PluginSettings, dependencies: PluginDependencies): Promise<string | null> {
  try {
    const implementation = module.create(settings, dependencies) as MachineNamed;
    return typeof implementation.machineName === "function" ? await implementation.machineName() : null;
  } catch {
    return null;
  }
}

/**
 * The release of a loaded plugin: what its `release` took off the machine, and a throw as a refusal's words.
 * @param module the plugin's loaded module
 * @param settings the settings the plugin's block holds
 * @param dependencies the dependencies the plugin is built with
 */
function releaseOf(module: PluginModule, settings: PluginSettings, dependencies: PluginDependencies): ReleaseStep {
  return () => {
    try {
      return module.release?.(settings, dependencies) ?? { ok: true, detail: "" };
    } catch (error) {
      return { ok: false, detail: Error.isError(error) ? error.message : String(error) };
    }
  };
}
