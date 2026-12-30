import type { Ask } from "./ask-fold.types.ts";

/** The open asks, the time the list is written and its length limit. */
export type RenderListOptions = { open: Ask[]; nowMs: number; maxText: number; };

/** How many asks follow a list line, and the length limit they must fit in. */
export type OverflowOptions = { after: number; maxText: number; };
