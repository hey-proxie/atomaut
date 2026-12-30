import type { PluginSettings, StepResult } from "../../src/plugins/manifest/module.types.ts";

/** The terminal a machine of the onboard tests has: whether one is there. */
export type TerminalOptions = { interactive: boolean };

/** What running every onboard step gives: each step's result and the settings after them. */
export type RunOutcome = { results: StepResult[]; settings: PluginSettings };
