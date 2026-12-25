import { providersOfText } from "../../ticket-mode/providers/providers.ts";
import type { TicketSettings } from "../../ticket-mode/settings/settings.ts";
import type { StepResult } from "../../plugins/manifest.types.ts";
import type { PluginDeps } from "../../plugins/manifest.types.ts";
import { realPluginDeps } from "../../plugins/active.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { importEnabled, settingsOfBlock } from "../../plugins/loader.ts";
import type { ImportModule } from "../../plugins/loader.types.ts";
import { blockOf } from "../../plugins/concerns.ts";
import { gateHelpers } from "../../plugins/reviewing-gate.ts";

/**
 * What the enabled plugins keep true, as a function to run once the update is done. Their entry modules are imported NOW, before the checkout moves, so the code that runs is the code that
 * was loaded with the core that is running it; nothing is built, so nothing is read of the machine for a plugin that keeps nothing (a tracker's key stays unread). A host file that cannot
 * be read as ticket settings (none, or one the reader refuses) keeps what the providers it names, or the defaults, keep: the stacking extension was kept for the person's own `gh` account
 * whatever the file said. A plugin that cannot be imported is said, as an error, when the function runs. A plugin's `keep` that throws is said, never raised.
 * @param settings the ticket settings read from the host file, or null when there are none
 * @param env the environment the plugins' dependencies read
 * @param seams stand-ins for the plugin dependencies (`deps`), the module importer (`importModule`) and the host file's text (`hostText`)
 */
export async function pluginUpkeep(settings: TicketSettings | null, env: NodeJS.ProcessEnv = process.env, seams: Readonly<{ deps?: PluginDeps; importModule?: ImportModule; hostText?: string | null }> = {}): Promise<() => readonly StepResult[]> {
  const providers = settings?.providers ?? providersOfText(seams.hostText ?? null);
  const deps = seams.deps ?? realPluginDeps({ reviewing: gateHelpers(), env, stateDir: settings?.stateDir ?? "", pick: settings?.pick ?? "assigned", clones: settings?.clones ?? {} });
  const { modules, refusals } = await importEnabled(providers, defaultCatalog(), seams.importModule);
  return () => [
    ...refusals.map(({ plugin, concern, why }): StepResult => ({ ok: false, detail: `the ${concern} plugin ${plugin} was refused: ${why}` })),
    ...modules.flatMap((loaded) => keptBy(loaded, providers, deps)),
  ];
}

type LoadedPlugin = Awaited<ReturnType<typeof importEnabled>>["modules"][number];

function keptBy({ plugin, module }: LoadedPlugin, providers: TicketSettings["providers"], deps: PluginDeps): readonly StepResult[] {
  const block = blockOf(plugin.concern);
  const { keep } = module;
  if (block === null || keep === undefined) return [];
  return keptOrSaid(plugin.name, () => keep.call(module, settingsOfBlock(providers.blocks[block]), deps));
}

function keptOrSaid(name: string, keep: () => readonly StepResult[]): readonly StepResult[] {
  try {
    return keep();
  } catch (error) {
    return [{ ok: false, detail: `the ${name} plugin could not be kept up: ${error instanceof Error ? error.message : String(error)}` }];
  }
}
