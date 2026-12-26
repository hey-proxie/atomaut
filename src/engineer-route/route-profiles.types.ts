import type { TierProfile } from "../worker-profile.ts";

/** Haiku's profile for a row, or the reason it was refused: the one a route is decided with, or nothing and why. */
export type HaikuAsk = { profile: TierProfile } | { refused: string };
