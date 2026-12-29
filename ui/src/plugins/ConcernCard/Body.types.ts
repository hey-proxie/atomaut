import type { Concern } from "../plugins-model.types.ts";

/** The props of a card's body: the concern whose checks, plugin and settings are drawn. */
export type BodyProps = Readonly<{ concern: Concern }>;
