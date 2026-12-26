import type { ProviderBlock } from "../../plugins/concerns.ts";
import type { Catalog } from "../../plugins/manifest.ts";

/** The plugin a block names, and whether it is enabled. */
export type Named = Readonly<{ provider: string; enabled: boolean }>;

/** The block, the plugin it names, whether it is enabled, and the registry the plugin is named in. */
export type PluginEnablement = { block: ProviderBlock; provider: string; enabled: boolean; catalog: Catalog };

/** The block, its object, the plugin it names, the settings the plugin declares, and where the block is named: the keys checked against them. */
export type UndeclaredKeys = Readonly<{ block: ProviderBlock; value: Record<string, unknown>; provider: string; allowed: string[]; at: string }>;
