/** The epoch ms the Claude process in a pane started, or null when it cannot be read: a read that fails says nothing about the work. */
export type PaneClaudeStart = (pane: string) => number | null | Promise<number | null>;

/** Reads the text of the file at a path. */
export type TextReader = (path: string) => Promise<string>;
