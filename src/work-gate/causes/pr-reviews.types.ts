/** Whether the host was read this tick, and what the read gave: `stamps` is null when git refused. */
export type StampsAsked = { stamps: Map<string, string> | null };
