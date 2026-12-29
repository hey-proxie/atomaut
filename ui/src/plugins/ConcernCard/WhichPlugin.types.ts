import type { Concern } from "../plugins-model.types.ts";

/** The props of the plugin a card shows in its head. */
export type WhichPluginProps = Readonly<{ concern: Concern }>;
