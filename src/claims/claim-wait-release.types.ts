import type { Reading } from "../claim-stall/stall-causes-and-claim-readings.ts";

/** A reading that releases its claim, read off its `why`. */
export type ReleaseOf = Extract<Reading, { kind: "release"; }>;
