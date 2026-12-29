/** The hosts a board's store was last read to have lines from, and when. */
export type HostsRead = Readonly<{ at: number; hosts: readonly string[] }>;
