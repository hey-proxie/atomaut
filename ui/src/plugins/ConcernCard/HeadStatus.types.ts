import type { Concern } from "../plugins-model.types.ts";

/** The props of a card's status in its head. */
export type HeadStatusProps = Readonly<{ concern: Concern }>;
