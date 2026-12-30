import { importEnabled, settingsOfBlock } from "../../plugins/activation/loader.ts";
import { realPluginDependencies } from "../../plugins/active.ts";
import { blockOf } from "../../plugins/concerns.ts";
import { gateHelpers } from "../../plugins/handed-to-plugins/reviewing-gate.ts";
import type { PluginDependencies } from "../../plugins/manifest.ts";
import type { StepResult } from "../../plugins/manifest/module.types.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { providersOfText } from "../../ticket-mode/providers/providers.ts";
import type { TicketSettings } from "../../ticket-mode/settings/index.types.ts";
import type { LoadedPlugin, PluginUpkeepSeams, UpkeepSteps } from "./plugin-upkeep.types.ts";

/**
 * What the enabled plugins keep true, as a function to run once the update is done. Their entry modules are imported NOW, before the checkout moves, so the code that runs is the code that
 * was loaded with the core that is running it; nothing is built, so nothing is read of the machine for a plugin that keeps nothing (a tracker's key stays unread). A host file that cannot
 * be read as ticket settings (none, or one the reader refuses) keeps what the providers it names, or the defaults, keep: the stacking extension was kept for the person's own `gh` account
 * whatever the file said. A plugin that cannot be imported is said, as an error, when the function runs. A plugin's `keep` that throws is said, never raised.
 * @param settings the ticket settings read from the host file, or null when there are none
 * @param seams the environment the plugins' dependencies read (`env`, which defaults to this process's), stand-ins for the plugin dependencies (`deps`), the module importer (`importModule`) and the host file's text (`hostText`)
 */
export async function pluginUpkeep(settings: TicketSettings | null, seams: PluginUpkeepSeams = {}): Promise<UpkeepSteps> {
  const providers = settings?.providers ?? providersOfText(seams.hostText ?? null);
  const dependencies = seams.deps ?? realPluginDependencies({ reviewing: gateHelpers(), env: seams.env ?? process.env, stateDir: settings?.stateDir ?? "", pick: settings?.pick ?? "assigned", clones: settings?.clones ?? {} });
  const { modules, refusals } = await importEnabled(providers, defaultCatalog(), seams.importModule);
  return () => [
    ...refusals.map(({ plugin, concern, why }): StepResult => ({ ok: false, detail: `the ${concern} plugin ${plugin} was refused: ${why}` })),
    ...modules.flatMap((loaded) => keptBy(loaded, providers, dependencies)),
  ];
}

function keptBy({ plugin, module }: LoadedPlugin, providers: TicketSettings["providers"], dependencies: PluginDependencies): readonly StepResult[] {
  const block = blockOf(plugin.concern);
  const { keep } = module;
  if (block === null || keep === undefined) return [];
  return keptOrSaid(plugin.name, () => keep.call(module, settingsOfBlock(providers.blocks[block]), dependencies));
}

function keptOrSaid(name: string, keep: UpkeepSteps): readonly StepResult[] {
  try {
    return keep();
  } catch (error) {
    return [{ ok: false, detail: `the ${name} plugin could not be kept up: ${Error.isError(error) ? error.message : String(error)}` }];
  }
}
