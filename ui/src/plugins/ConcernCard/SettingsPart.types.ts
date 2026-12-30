import type { Concern, Plugin } from "../plugins-model.types.ts";

/** The props of the settings part of a body: the concern and the plugin it acts on, if any. */
export type SettingsPartProps = Readonly<{ concern: Concern; target: Plugin | null }>;
