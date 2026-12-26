/** Where a run's terminal is, or null while it has none, and whether the run is over, which means it never will. */
export type TerminalLook = Readonly<{ link: string | null; over: boolean }>;

/** The part of a run a terminal link is made from: its id and phase, and its workspace and pane when it has them. */
export type RunLinkSource = Readonly<{ id: string; phase: string; workspace?: string; pane?: string }>;

/** Looks at a run's terminal, and answers where it is and whether the run is over. */
export type LookAtTerminal = () => Promise<TerminalLook>;
