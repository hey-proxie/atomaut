import type { Catalog, CatalogPlugin, PluginDeps } from "./manifest.ts";

/** A catalog plugin that is bundled with its own folder and entry module, so it has code to run on a host. */
export type HostPlugin = CatalogPlugin & Readonly<{ dir: string; entry: string }>;

/** The options of loading a code host synchronously: the environment, how to make the plugin's deps from it, and the catalog. */
export type CodeHostLoadOptions = { env: NodeJS.ProcessEnv; depsFor: (environment: NodeJS.ProcessEnv) => PluginDeps; catalog?: Catalog };

/** Makes the deps a code host plugin is built with. */
export type PluginDependenciesSource = () => PluginDeps;
