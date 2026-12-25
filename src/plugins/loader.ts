// @ts-check
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { attemptAsync, messageOf } from "../lib/attempt.ts";
import { type Concern, PROVIDER_BLOCKS, type ProviderBlock } from "./concerns.ts";
import { DEFAULT_PROVIDER } from "../ticket-mode/providers/providers.ts";
import type { BlockReport } from "../ticket-mode/providers/setting-reads.types.ts";
import type { Providers } from "../ticket-mode/providers/providers.types.ts";
import type { Catalog, CatalogPlugin, LoadedPlugin, PluginDeps, PluginModule, PluginSettings } from "./manifest.ts";
import { blockSettings, pluginNamed } from "./registry.ts";
import { finalRefusal, isFinalRefusal } from "./final-refusal.ts";
import { readsConcernContract, unreadMajorRefusal } from "./version.ts";
import { outsideClient, type OutsideClient, type OutsideService } from "../ticket-mode/outside-calls/outside-client.ts";

/**
 * What loading found: the plugins that loaded, and one refusal for each that did not, naming it. A plugin whose module imported but whose `create` threw is a refusal and also
 * `unbuilt`, so doctor can still run its checks: the checks are how a person learns why `create` threw (a key that cannot be read), and they need no implementation.
 */
export type LoadResult = Readonly<{
  loaded: readonly LoadedPlugin[];
  unbuilt: readonly Readonly<{ plugin: CatalogPlugin; module: PluginModule }>[];
  refusals: readonly Refusal[];
}>;

/** One plugin the loader refused. `final` is present, and `true`, only when the refusal says a restart cannot mend it (HEY-180). */
type Refusal = Readonly<{ plugin: string; concern: Concern; why: string; final?: true }>;

/** An enabled plugin and what its block says. */
type Enabled = Readonly<{ plugin: CatalogPlugin; report: BlockReport }>;

/** What importing and building a plugin takes. */
type Building = Readonly<{ deps: PluginDeps; importModule: ImportModule }>;

/** A `LoadResult` while it is filled. */
type Loading = { loaded: LoadedPlugin[]; unbuilt: LoadResult["unbuilt"][number][]; refusals: LoadResult["refusals"][number][] };

/** The service whose figure a plugin of each concern calls through the outside client: core names no tracker's address, so the tracker's calls are the `linear` figure whichever plugin it is. */
const SERVICE_OF: Partial<Readonly<Record<Concern, OutsideService>>> = { tracker: "linear", codeHost: "github" };

/** Imports a module by its file URL: the default is `import()`, and a test passes its own. */
export type ImportModule = (url: string) => Promise<unknown>;

export const isPluginModule = (value: unknown): value is PluginModule => typeof value === "object" && value !== null
  && typeof (value as PluginModule).create === "function" && typeof (value as PluginModule).doctorChecks === "function" && Array.isArray((value as PluginModule).onboardSteps);

/**
 * The entry modules of the bundled plugins the host enables, imported and NOT built: `create` is not called, so nothing is read or asked of the machine. A caller that needs only
 * what a module exports (`atomaut update` asks each for what it `keep`s) uses this, so it does not read a tracker's key for it. A plugin that cannot be imported is a refusal, by name.
 *
 * @param providers the host's provider blocks, with what each one enables
 * @param catalog the plugins the checkout holds
 * @param importModule imports a module by its file URL; a test passes its own
 */
export async function importEnabled(providers: Providers, catalog: Catalog, importModule: ImportModule = (url) => import(url)): Promise<Readonly<{
  modules: readonly Readonly<{ plugin: CatalogPlugin; module: PluginModule }>[]; refusals: LoadResult["refusals"];
}>> {
  const modules: { plugin: CatalogPlugin; module: PluginModule }[] = [];
  const refusals: Refusal[] = [];
  for (const { plugin } of enabledBundled(providers, catalog, PROVIDER_BLOCKS)) {
    const imported = await attemptAsync(() => importPlugin(plugin, importModule));
    if (imported.ok) modules.push({ plugin, module: imported.value });
    else refusals.push(loadRefusalOf(plugin, imported.error));
  }
  return { modules, refusals };
}

/** The bundled plugins that `blocks` of `providers` name and enable, as `catalog` holds them, each with its block's report. */
function enabledBundled(providers: Providers, catalog: Catalog, blocks: readonly ProviderBlock[]): Enabled[] {
  return blocks.flatMap((block) => {
    const report = providers.blocks[block];
    const plugin = report.enabled ? pluginNamed(catalog, report.provider) : undefined;
    return plugin?.where === "bundled" ? [{ plugin, report }] : [];
  });
}

/** The refusal of `plugin`, which `error` stopped from loading. */
function loadRefusalOf(plugin: CatalogPlugin, error: unknown): LoadResult["refusals"][number] {
  return { plugin: plugin.name, concern: plugin.concern, why: messageOf(error), ...(isFinalRefusal(error) ? { final: true as const } : {}) };
}

/**
 * A bundled plugin's entry module, imported and checked: REFUSES, by name, a contract major this atomaut does not read and a module that is not a plugin's.
 *
 * @param plugin the bundled plugin whose entry module is imported
 * @param importModule imports a module by its file URL; a test passes its own
 */
export async function importPlugin(plugin: CatalogPlugin, importModule: ImportModule = (url) => import(url)): Promise<PluginModule> {
  const refusal = refusalOf(plugin);
  if (refusal !== null) throw finalRefusal(refusal);
  if (plugin.dir === null || plugin.entry === null) throw finalRefusal(`plugin ${plugin.name} is bundled but names no entry module`);
  const module = await importModule(pathToFileURL(join(plugin.dir, plugin.entry)).href);
  if (!isPluginModule(module)) throw finalRefusal(`plugin ${plugin.name}: ${plugin.entry} must export create, doctorChecks and onboardSteps`);
  return module;
}

/**
 * The reason a bundled plugin cannot be loaded, or null when it can. The host file's reader refuses an unsupported major at start, so this refuses too: a caller that built its own settings cannot load what the reader would have refused.
 *
 * @param plugin the bundled plugin whose contract is read
 */
export function refusalOf(plugin: CatalogPlugin): string | null {
  if (!readsConcernContract(plugin.concern, plugin.contract)) return unreadMajorRefusal(plugin.name, plugin.concern, { version: plugin.contract });
  return null;
}

/**
 * Load the bundled plugins the host enables: for each block of `providers` that names a plugin and is enabled, import it and call `create`. A disabled block, a
 * block that names `none`, a built-in and a fake are skipped, and their code is not read. `blocks` narrows it to some blocks, for a caller that needs one concern and
 * must not build the others (`ticket:review` needs the code host, and must not read the tracker's key for it). A plugin that fails is one refusal, and the others still load: the caller
 * that starts the board throws on any refusal, and doctor lists each one.
 *
 * @param providers the host's provider blocks, with what each one enables
 * @param catalog the plugins the checkout holds
 * @param options what the plugins are built with, and which blocks
 * @param options.deps the runtime helpers each plugin is built with
 * @param options.importModule imports a module by its file URL; a test passes its own
 * @param options.blocks the blocks to load, all of them by default
 */
export async function loadEnabled(providers: Providers, catalog: Catalog, options: { deps: PluginDeps; importModule?: ImportModule; blocks?: readonly ProviderBlock[] }): Promise<LoadResult> {
  const { deps, importModule = (url) => import(url), blocks = PROVIDER_BLOCKS } = options;
  const loading: Loading = { loaded: [], unbuilt: [], refusals: [] };
  for (const enabled of enabledBundled(providers, catalog, blocks)) await loadInto(loading, enabled, { deps, importModule });
  return loading;
}

async function loadInto(loading: Loading, { plugin, report }: Enabled, { deps, importModule }: Building): Promise<void> {
  let module: PluginModule | null = null;
  try {
    module = await importPlugin(plugin, importModule);
    loading.loaded.push({ plugin, implementation: module.create(settingsOfBlock(report), depsFor(plugin.concern, deps)), module });
  } catch (error) {
    loading.refusals.push(loadRefusalOf(plugin, error));
    if (module !== null) loading.unbuilt.push({ plugin, module });
  }
}

/**
 * The values of a block's settings: a setting the file does not hold is left out.
 *
 * @param report the block's report, with each setting and its value
 */
export function settingsOfBlock(report: BlockReport): PluginSettings {
  return Object.fromEntries(Object.entries(report.settings).filter(([, setting]) => setting.value !== undefined).map(([name, setting]) => [name, setting.value]));
}

/**
 * The deps a plugin of `concern` is given: a tracker and a code host are each given the board's outside client bound to their service: their calls are timed, retried, held off by the breaker and
 * counted once there. Every other plugin gets `deps` as they are.
 *
 * @param concern the concern of the plugin the deps are for
 * @param deps the deps the plugin is given otherwise
 * @param client the outside client the calls go through
 */
export function depsFor(concern: Concern, deps: PluginDeps, client: OutsideClient = outsideClient): PluginDeps {
  const service = SERVICE_OF[concern];
  if (service === undefined) return deps;
  return { ...deps, outside: (attempt, options) => client.call(service, attempt, options) };
}

/**
 * The concern's DEFAULT plugin, loaded for a block that is switched off (the exposure of a host whose block says `enabled: false` serves on loopback only, which is `local`): the
 * default is imported and given the settings the block holds that it declares. It does not look at `enabled`, since the caller asks because the block is off. A default that cannot be
 * loaded is the refusal, by name.
 *
 * @param block the provider block whose default is loaded
 * @param providers the host's provider blocks, with what each one enables
 * @param options where the default is looked up and what it is built with
 * @param options.catalog the plugins the checkout holds
 * @param options.deps the runtime helpers the default is built with
 * @param options.importModule imports a module by its file URL; a test passes its own
 */
export async function loadDefault(block: ProviderBlock, providers: Providers, options: { catalog: Catalog; deps: PluginDeps; importModule?: ImportModule }): Promise<Readonly<{
  loaded?: LoadedPlugin; refusal?: Refusal;
}>> {
  const { catalog, deps, importModule = (url) => import(url) } = options;
  const name = DEFAULT_PROVIDER[block];
  const plugin = pluginNamed(catalog, name);
  if (plugin === undefined || plugin.where !== "bundled") return { refusal: { plugin: name, concern: plugin?.concern ?? "exposure", why: `the default ${block} plugin ${name} is not a bundled plugin of this checkout`, final: true } };
  const built = await attemptAsync(() => buildDefault({ plugin, report: providers.blocks[block] }, { deps, importModule }));
  return built.ok ? { loaded: built.value } : { refusal: loadRefusalOf(plugin, built.error) };
}

async function buildDefault({ plugin, report }: Enabled, { deps, importModule }: Building): Promise<LoadedPlugin> {
  const module = await importPlugin(plugin, importModule);
  const declared = new Set(blockSettings(plugin));
  const own = Object.fromEntries(Object.entries(settingsOfBlock(report)).filter(([setting]) => declared.has(setting)));
  return { plugin, implementation: module.create(own, depsFor(plugin.concern, deps)), module };
}
