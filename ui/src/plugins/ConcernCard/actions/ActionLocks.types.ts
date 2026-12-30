import type { Plugin } from "../../plugins-model.types.ts";

/** The props of the reasons a plugin's controls are locked. */
export type ActionLocksProps = Readonly<{ plugin: Plugin; reasons: readonly string[] }>;
