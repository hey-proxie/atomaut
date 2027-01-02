/** The hosts a board's store was last read to have lines from, those it holds doctor rows of and those it holds scope figures of (each absent until that list was read), and when. */
export type HostsRead = Readonly<{ at: number; hosts: readonly string[]; doctorHosts?: readonly string[]; figureHosts?: readonly string[] }>;
