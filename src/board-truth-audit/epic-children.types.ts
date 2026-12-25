/** The options of a fake epic tracker: its children, the author of each ruling comment, the repository each child is in, and the children the port refuses. */
export type EpicTrackerOptions = { children: any[]; authors?: Record<string, string>; scopeOf?: Record<number, string>; refused?: number[] };
