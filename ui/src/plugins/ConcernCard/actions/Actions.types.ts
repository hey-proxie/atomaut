import type { Concern, Plugin } from "../../plugins-model.types.ts";

/** The props of the buttons of the card's plugin. */
export type ActionsProps = Readonly<{ concern: Concern; plugin: Plugin }>;
