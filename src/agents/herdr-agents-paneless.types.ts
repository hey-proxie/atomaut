/** The panes a test's herdr refuses or fails on: those gone, and the error each pane's read throws, by pane name. */
export type PaneFaults = { gone?: string[]; readFails?: Record<string, Error> };

/** The refusals a pane read is given: the panes that are gone, and the error each pane's read throws. */
export type PaneReadRefusals = { gone: string[]; readFails: Record<string, Error> };

/** What one drop tick keeps and says: the orders still queued, and the lines it wrote. */
export type DropResult = { kept: readonly { id: string }[]; lines: string[] };

/** One tick of the paneless drop, at a given time. */
export type DropTick = (now: number) => DropResult;

/** A pane a test's herdr lists: the agent's name, its status, and the pane it runs in. */
export type Pane = { name: string; status: string; pane: string };
