import type { importEnabled } from "../../plugins/loader.ts";
import type { ImportModule } from "../../plugins/loader.types.ts";
import type { PluginDeps as PluginDependencies } from "../../plugins/manifest.ts";
import type { StepResult } from "../../plugins/manifest.types.ts";

/** Where pluginUpkeep reads its environment, and its stand-ins: the plugin dependencies, the module importer and the host file's text. */
export type PluginUpkeepSeams = Readonly<{ env?: NodeJS.ProcessEnv; deps?: PluginDependencies; importModule?: ImportModule; hostText?: string | null }>;

/** The steps the enabled plugins keep true, run once the update is done. */
export type UpkeepSteps = () => readonly StepResult[];

/** One enabled plugin whose entry module was imported. */
export type LoadedPlugin = Awaited<ReturnType<typeof importEnabled>>["modules"][number];
