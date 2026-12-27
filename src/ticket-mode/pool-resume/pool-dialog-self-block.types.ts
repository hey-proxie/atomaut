/** A dialog the pool leaves to Claude Code to block: the workspace it shows in, what tells it from another, and the time it is held until. */
export type Held = Readonly<{ pane: string; dialog: string; until: number }>;
