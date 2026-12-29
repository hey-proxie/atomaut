import type { Concern } from "../plugins-model.types.ts";

/** The props of a card's head: the concern, whether it is open, and what toggles it. */
export type HeadProps = Readonly<{ concern: Concern; open: boolean; onToggle: () => void }>;
