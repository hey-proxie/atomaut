import type { Concern, ProviderBlock } from "./concerns.ts";
import type { BlockReport } from "../ticket-mode/providers/setting-reads.types.ts";
import type { PluginModule } from "./manifest.types.ts";
import type { PluginDeps as PluginDependencies } from "./manifest.types.ts";
import type { LoadedPlugin } from "./manifest.types.ts";
import type { CatalogPlugin } from "./manifest.types.ts";
import type { Catalog } from "./manifest.types.ts";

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
export type Refusal = Readonly<{ plugin: string; concern: Concern; why: string; final?: true }>;

/** An enabled plugin and what its block says. */
export type Enabled = Readonly<{ plugin: CatalogPlugin; report: BlockReport }>;

/** What importing and building a plugin takes. */
export type Building = Readonly<{ deps: PluginDependencies; importModule: ImportModule }>;

/** A `LoadResult` while it is filled. */
export type Loading = { loaded: LoadedPlugin[]; unbuilt: LoadResult["unbuilt"][number][]; refusals: LoadResult["refusals"][number][] };

/** Imports a module by its file URL: the default is `import()`, and a test passes its own. */
export type ImportModule = (url: string) => Promise<unknown>;

/** The options of loading the enabled plugins: what core gives them, how their modules are imported, and which blocks to load. */
export type LoaderOptions = { deps: PluginDependencies; importModule?: ImportModule; blocks?: readonly ProviderBlock[] };

/** The options of loading the default plugin of one block: the catalog, what core gives it, and how its module is imported. */
export type DefaultLoaderOptions = { catalog: Catalog; deps: PluginDependencies; importModule?: ImportModule };

/** A plugin's module, as the loader imports it. */
export type ModuleOfPlugin = { plugin: CatalogPlugin; module: PluginModule };

/** The modules of the enabled plugins that imported, and the refusals of the ones that did not. */
export type ImportedEnabled = Readonly<{ modules: readonly Readonly<ModuleOfPlugin>[]; refusals: LoadResult["refusals"] }>;

/** The default plugin of a block that loaded, or the refusal that says why it did not. */
export type DefaultLoaded = Readonly<{ loaded?: LoadedPlugin; refusal?: Refusal }>;

/** Imports a plugin module by its file URL. */
export type ModuleImporter = (url: string) => Promise<unknown>;

/** A test's function that throws, so that a module's create fails the way a plugin's would. */
export type Thrower = () => never;
