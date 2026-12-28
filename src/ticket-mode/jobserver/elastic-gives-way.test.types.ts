/** Who holds leases beside an elastic one: the processes of filled runs, the processes that hold one job each, and the host's state. */
export type Sharing = Readonly<{ filled: readonly number[]; others: readonly number[]; state: "calm" | "busy" }>;
