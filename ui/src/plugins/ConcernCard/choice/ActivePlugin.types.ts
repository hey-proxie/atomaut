import type { Concern } from "../../plugins-model.types.ts";

/** The props of the active plugin choice of a concern. */
export type ActivePluginProps = Readonly<{ concern: Concern }>;
