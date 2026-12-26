/** What differs between the recorded hosts: the load, the share in use, whether the run's loops are pinned or its scope has a quota, and another run's `cpu some`. */
export type Recorded = { load: number; inUse: number; pinned?: boolean; quota?: boolean; other?: number };

/** The time a made-up host has reached, in ms. */
export type Clock = { at: number };
