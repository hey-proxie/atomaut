// @ts-check
// module: what a person may type into a run's pane (HEY-5) -- DATA, with no import, so `agent-org mcp` names it in its tool's schema without loading the pool

/** The keys that may be sent to a pane, as `herdr agent send-keys` names them. A fixed list, so a mistyped key name never reaches the agent. */
export const PANE_KEYS = ["esc", "enter", "up", "down", "tab", "space", "1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;
export type PaneKey = (typeof PANE_KEYS)[number];

/** The most keys sent in one call. */
export const MAX_PANE_KEYS = 10;

/** The most characters of one line of text. */
export const MAX_PANE_TEXT = 2000;
