
/**
 * What a pane's dialog is. An `unrecognised` one carries its `text` (A11-496): its own lines above the question, the question and the choices, cut to `DIALOG_TEXT_CHARS`, for the board's log. A `trust` prompt is never answered here:
 * trusting a directory is a person's call. An `unrecognised` one also carries `dialog`, which tells it from another, and `blocksInMs` when it says Claude Code will block the request by itself (HEY-471). A `resume-menu` is answered by the board (`pool-resume/resume-menu.ts`, HEY-398). An `unrecognised` prompt is not pressed either: the pool restarts the agent once (`pool-dialog-restart.ts`, A11-496), then leaves it for a person.
 */
export type PanePrompt =
  | { kind: "safety"; command: string; warning: string; firstLine: string; agent?: string }
  | { kind: "trust"; dir: string | null; firstLine: string }
  | { kind: "resume-menu"; firstLine: string }
  | { kind: "unrecognised"; firstLine: string; text: string; dialog: string; blocksInMs?: number };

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

/** Lines with Claude Code's self-block notice taken out, and the time the notice named. */
export type TakenNotice = { rest: string[]; blocksInMs?: number };
