import type { CatalogPlugin, PluginDeps as PluginDependencies } from "../../plugins/manifest.ts";
import type { StepResult } from "../../plugins/manifest.types.ts";
import type { Providers } from "../../ticket-mode/providers/providers.types.ts";
import type { PlannedBlocks } from "./provider-blocks.types.ts";
import type { OnboardOptions, Session } from "./run-inputs.types.ts";

/** What the plugin steps of one block are run with: onboard's options, the planned blocks, the answers, the providers and the session. */
export type PluginContext = Readonly<{ options: OnboardOptions; planned: PlannedBlocks | null; answered: boolean; providers: Providers; existing: Providers["blocks"]; pluginDependencies: PluginDependencies; dependencies: Session }>;

/** What the plugin steps read: onboard's options, the host file, its tickets, the profile's blocks, whether a profile answered, and the clones. */
export type PluginStepInput = Readonly<{ options: OnboardOptions; host: Record<string, unknown>; tickets: Record<string, unknown>; planned: PlannedBlocks | null; answered: boolean; clones: Readonly<Record<string, string>>; existing: Providers["blocks"] }>;

/** What a plugin's line is said from: the plugin, what its steps said, and what onboard did to its block. */
export type PluginSayInput = Readonly<{ plugin: CatalogPlugin; answers: readonly StepResult[]; installed: string }>;

/** The host file and the clones the plugins' dependencies are read from. */
export type PluginDependencyInput = Readonly<{ host: Record<string, unknown>; clones: Readonly<Record<string, string>> }>;
