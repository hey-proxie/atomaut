import type { importEnabled, ImportModule } from "../../plugins/loader.ts";
import type { PluginDeps as PluginDependencies, StepResult } from "../../plugins/manifest.ts";

/** Where pluginUpkeep reads its environment, and its stand-ins: the plugin dependencies, the module importer and the host file's text. */
export type PluginUpkeepSeams = Readonly<{ env?: NodeJS.ProcessEnv; deps?: PluginDependencies; importModule?: ImportModule; hostText?: string | null }>;

/** The steps the enabled plugins keep true, run once the update is done. */
export type UpkeepSteps = () => readonly StepResult[];

/** One enabled plugin whose entry module was imported. */
export type LoadedPlugin = Awaited<ReturnType<typeof importEnabled>>["modules"][number];
