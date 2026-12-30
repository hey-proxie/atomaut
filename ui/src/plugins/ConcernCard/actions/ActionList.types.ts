import type { Concern, Plugin } from "../../plugins-model.types.ts";

/** The props of the list of the card's buttons. */
export type ActionListProps = Readonly<{ concern: Concern; plugin: Plugin }>;
