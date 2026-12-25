import type { CanaryState } from "../../../org-health/fleet-build-readings.ts";

/** The reading a flag reader is given: the reading a caller already holds, which a test passes so the answer does not move with the host. */
export type FlagReadingOptions = { asked?: boolean; };

/** Reads the canary state the machinery flags are kept in. */
export type CanaryStateReader = () => CanaryState;
