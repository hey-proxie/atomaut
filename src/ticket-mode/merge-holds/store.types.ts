import type { Holds } from "./decide.types.ts";

/** A change to the record of held pull requests: what the record is then, as the change says. */
export type HoldsChange = (holds: Holds) => Holds;
