import type { CanaryState } from "../../org-health/fleet-build-readings.ts";

/** The canary state as the test reads it back, with the record of who switched each flag and when. */
export type SwitchRecordedCanaryState = CanaryState & { flags: Record<string, { setBy?: string; setAt?: number; signals: string[] }> };
