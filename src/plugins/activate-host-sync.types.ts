import type { PluginDependencies } from "./manifest.types.ts";
import type { CatalogPlugin } from "./manifest.types.ts";
import type { Catalog } from "./manifest.types.ts";

/** A catalog plugin that is bundled with its own folder and entry module, so it has code to run on a host. */
export type HostPlugin = CatalogPlugin & Readonly<{ dir: string; entry: string }>;

/** The options of loading a code host synchronously: the environment, how to make the plugin's deps from it, and the catalog. */
export type CodeHostLoadOptions = { env: NodeJS.ProcessEnv; depsFor: (environment: NodeJS.ProcessEnv) => PluginDependencies; catalog?: Catalog };

/** Makes the deps a code host plugin is built with. */
export type PluginDependenciesSource = () => PluginDependencies;
