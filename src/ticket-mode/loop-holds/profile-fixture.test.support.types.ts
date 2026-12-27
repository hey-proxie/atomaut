import type { ProfileNode } from "./loop-holds.types.ts";

/** A node of a made profile, whose children are added as they are made. */
export type MadeNode = ProfileNode & { children: number[] };

/** A made sample: a stack written leaf first, and the ms since the sample before it. */
export type MadeSample = readonly [string, number];
