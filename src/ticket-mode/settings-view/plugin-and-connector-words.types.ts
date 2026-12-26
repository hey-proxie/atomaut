import type { PluginState } from "../plugin-settings/plugins.ts";
import type { PluginInstall } from "../plugin-settings/plugins.types.ts";

/** One plugin's line on the Settings page: its name, where it is installed, and whether a worker's session loads it. */
export type PluginLine = Readonly<{ plugin: string; installed: string; loads: string }>;

/** The plugins to say in words, and whether Claude Code's install record can be read. */
export type PluginLinesInput = Readonly<{ readable: boolean; plugins: readonly PluginState[] }>;

/** What the install record says of one plugin: whether a worker's session loads it, why not, and its installs. */
export type LoadsFacts = Readonly<{ loads: boolean | null; why: string | null; installs: readonly PluginInstall[] }>;
