
/** A safety prompt a pane shows, as it was recognised. */
export type PanePrompt =
  | { kind: "safety"; command: string; warning: string; firstLine: string; agent?: string }
  | { kind: "trust"; dir: string | null; firstLine: string }
  | { kind: "unrecognised"; firstLine: string; text: string };

/** A block of lines of a pane, with whether it is ruled. */
export type Block = { lines: string[]; ruled: boolean };

/** A tool's box in a pane: its command and what follows it. */
export type ToolBox = { command: string; after: string[]; boxed: boolean; agent?: string };

/** A tool's prompt as the safety check reads it, with whether it is boxed. */
export type ToolWarning = { command: string; warning: string; agent?: string; boxed: boolean };

/** The input of taking one line into a block. */
export type TakeLine = { blocks: Block[]; line: string; open: Block | undefined; blanks: number };

/** The open block and the blank lines seen so far. */
export type BlockState = { open: Block | undefined; blanks: number };

/** A tool's command and warning, with the agent that asks. */
export type ToolWarningText = { command: string; warning: string; agent?: string };
