/** The hosts a board's store was last read to have lines from, those it holds doctor rows of, and when. */
export type HostsRead = Readonly<{ at: number; hosts: readonly string[]; doctorHosts: readonly string[] }>;
