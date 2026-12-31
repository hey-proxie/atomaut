/**
 * Types of `command.ts`: the options of `atomaut eval`, and where it prints.
 */
import type { RunPlan } from "./plan.types.ts";

export type EvalOptions = Readonly<{ results?: string; plan?: string; out?: string }>;

/** A parsed command, ready to run: it answers its exit code. */
export type Command = () => number;

export type Writer = (text: string) => void;

/** A plan with the text of its file. */
export type Planned = Readonly<{ plan: RunPlan; planText: string }>;

export type Destination = Readonly<{ out: string | undefined; write: Writer }>;
