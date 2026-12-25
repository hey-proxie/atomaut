import type { FallbackSite } from "../outside-calls/fallback-once.types.ts";

/** Where a fresh agent is the fallback of (`site`), and `why` the board replaced the agent before it, as its brief says. */
export type Replacement = Readonly<{ site: FallbackSite; why: string }>;
