// @ts-check
import { createRequire } from "node:module";
import { join } from "node:path";

import { messageOf } from "../../lib/attempt.ts";
import { providersOfText } from "../../ticket-mode/providers/providers.ts";
import type { BlockReport } from "../../ticket-mode/providers/setting-reads.types.ts";
import type { CodeHost } from "../contracts/code-host.types.ts";
import type { Catalog, CatalogPlugin } from "../manifest.types.ts";
import type { PluginModule } from "../manifest/module.types.ts";
import { defaultCatalog, pluginNamed } from "../registry.ts";
import type { CodeHostLoadOptions, HostPlugin, PluginDependenciesSource } from "./activate-host-sync.types.ts";
import { isPluginModule, refusalOf, settingsOfBlock } from "./loader.ts";

/** A code host that cannot be loaded here: the reason, naming the plugin. */
export class CodeHostLoadRefusalError extends Error {
  override name = "CodeHostLoadRefusalError";
}

/**
 * Whether a plugin has code to run on a host: it is a bundled package with an entry module, and not a fake or a built-in.
 * @param plugin the catalog entry to test
 */
const isRunnableOnAHost = (plugin: CatalogPlugin): plugin is HostPlugin => plugin.where === "bundled" && plugin.dir !== null && plugin.entry !== null;

/**
 * The enabled code host plugin, loaded and built. `depsFor` makes the plugin's deps (core's, so this file imports none of the activation). REFUSES, naming the plugin, a code host that is a fake or
 * a built-in (no code to run on a host), a contract major this atomaut does not read, an entry that is not a plugin's, and a `create` that throws.
 * It imports neither the host file's reader nor the project's declaration, since those refuse a host with no project.
 * A program that already awaited `activatePlugins` gets its host from `activeCodeHost()` in `active.ts`, not from this load.
 * @param hostFileText the host file's text, or null when it does not read, which names the defaults as `activate-host.ts` does
 * @param options where the plugin's deps and its catalog come from
 * @param options.env the process environment, given to `depsFor`
 * @param options.depsFor makes the plugin's deps from the environment
 * @param options.catalog the plugins this checkout holds, read once per process by default
 */
export function loadCodeHostSync(hostFileText: string | null, options: CodeHostLoadOptions): CodeHost {
  const { env, depsFor, catalog = defaultCatalog() } = options;
  const providers = providersOfText(hostFileText, catalog);
  const report = providers.blocks.codeHost;
  const plugin = pluginNamed(catalog, report.provider);
  if (plugin === undefined || !isRunnableOnAHost(plugin)) throw unloadableCodeHostError(report, catalog);
  const refusal = refusalOf(plugin);
  if (refusal !== null) throw new CodeHostLoadRefusalError(`the code host plugin ${plugin.name} was refused: ${refusal}`);
  return createCodeHost(plugin, report, () => depsFor(env));
}

function unloadableCodeHostError(report: BlockReport, catalog: Catalog): CodeHostLoadRefusalError {
  const noneBundled = catalog.plugins.every((candidate) => candidate.where !== "bundled");
  return new CodeHostLoadRefusalError(noneBundled
    ? `the code host is ${report.provider}, but this tool's checkout holds no bundled plugin: its plugins/ folder is missing, so no code host can be loaded (reinstall the tool)`
    : `the code host is ${report.provider}, which has no code to run on a host: name a bundled code host plugin in tickets.providers.codeHost (\`atomaut plugin list\`)`);
}

/**
 * `plugin`, required and built with the settings of `report` and the deps `deps` makes. REFUSES, naming the plugin, whatever any of that throws.
 * @param plugin the code host plugin to require and build
 * @param report the code host block's report, whose settings the plugin gets
 * @param dependencies makes the deps the plugin is built with
 */
function createCodeHost(plugin: HostPlugin, report: BlockReport, dependencies: PluginDependenciesSource): CodeHost {
  try {
    return requirePluginModule(plugin).create(settingsOfBlock(report), dependencies()) as CodeHost;
  } catch (error) {
    throw new CodeHostLoadRefusalError(`the code host plugin ${plugin.name} was refused: ${messageOf(error)}`);
  }
}

/**
 * The entry module of `plugin`, required. Throws for one that is not a plugin's.
 * It is `require`d, not `import()`ed, because about 150 programs need the code host synchronously and cannot await `activatePlugins`. Node 24 allows `require` on an ES module graph only when it has no top-level `await`, which the GitHub plugin's has.
 * @param plugin the code host plugin whose entry module is loaded
 */
function requirePluginModule(plugin: HostPlugin): PluginModule {
  const module: unknown = createRequire(import.meta.url)(join(plugin.dir, plugin.entry));
  if (!isPluginModule(module)) throw new Error(`plugin ${plugin.name}: ${plugin.entry} must export create, doctorChecks and onboardSteps`);
  return module;
}
