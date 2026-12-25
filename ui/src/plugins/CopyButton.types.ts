/** The state of a Copy button: idle, copied, or failed where the browser refuses. */
export type Copied = "idle" | "copied" | "failed";

/** Whether a box holds a command or a fix, which the button's label names. */
export type CopyWhat = "command" | "fix";

/** Takes the state of a copy. */
export type CopiedReporter = (state: Copied) => void;

/** The props of a command box: the words before it, the command, and what it holds. */
export type CommandLineProps = Readonly<{ label?: string; text: string; what?: CopyWhat }>;

/** The props of a Copy button: the text it copies, and what it copies. */
export type CopyButtonProps = Readonly<{ text: string; what?: CopyWhat }>;
