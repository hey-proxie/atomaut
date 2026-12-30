import type { Concern, Plugin } from "../../plugins-model.types.ts";

/** The props of a plugin's secrets. */
export type SecretsProps = Readonly<{ concern: Concern; plugin: Plugin }>;
