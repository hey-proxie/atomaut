import type { Turn } from "../token-audit.types.ts";

/** The key a turn is grouped under. */
export type TurnKey = (turn: Turn) => string;
