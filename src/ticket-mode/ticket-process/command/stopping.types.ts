/** How stopping a unit came out: whether it lived, and what its supervisor said of having to kill it, or "". */
export type Stopping = Readonly<{ wasLive: boolean; killed: string }>;
