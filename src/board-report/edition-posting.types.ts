import type { GhRun } from "../board-data/checkout-commands.types.ts";

/** The options of the check for an already posted edition: its day, the report issue, the instant to look back from, and the gh call. */
export type EditionPostedOptions = { day: string; issue: string; now?: Date; run?: GhRun; };
