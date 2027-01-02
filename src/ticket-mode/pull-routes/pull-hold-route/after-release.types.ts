import type { Holder } from "./end-hold.types.ts";

/** A release that has gone through: where its decision stands, which holds it ended and what goes on holding the pull request. */
export type Ended = Holder & Readonly<{ heading: string; ended: readonly string[] }>;
