import type { Concern, Plugin } from "../../plugins-model.types.ts";

/** The props of one plugin option of the choice. */
export type PluginOptionProps = Readonly<{ concern: Concern; plugin: Plugin }>;
