import type { Choice, Concern, Plugin } from "../../plugins-model.types.ts";

/** The props of the radio of a plugin option. */
export type PluginRadioProps = Readonly<{ concern: Concern; plugin: Plugin; pick: Choice | null; blocked: boolean }>;
