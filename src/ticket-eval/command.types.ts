/**
 * Types of `command.ts`: the options of `atomaut eval`, and where it prints.
 */

export type EvalOptions = Readonly<{ results?: string; plan?: string; out?: string }>;

/** A parsed command, ready to run: it answers its exit code. */
export type Command = () => number;

export type Writer = (text: string) => void;

export type Destination = Readonly<{ out: string | undefined; write: Writer }>;
