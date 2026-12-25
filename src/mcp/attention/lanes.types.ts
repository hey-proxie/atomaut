import type { ATTENTION_LANES } from "./lanes.ts";
/** One of the lanes an attention item can be in. */
export type AttentionLane = (typeof ATTENTION_LANES)[number];

/** An item as the lane rule reads it: its kind and reason, and its lane when it has one. */
export type LaneableItem = Readonly<{ kind: string; reason: string; lane?: AttentionLane }>;
