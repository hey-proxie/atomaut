/**
 * Types of `command.ts`: the options of `atomaut eval`, and where it prints.
 */
import type { CaptureDependencies } from "./capture/case.types.ts";
import type { RunPlan } from "./plan.types.ts";
import type { RunHost } from "./run/run.types.ts";

export type EvalOptions = Readonly<{ results?: string; plan?: string; out?: string }>;

/** A parsed command, ready to run: it answers its exit code. */
export type Command = () => number;

export type Writer = (text: string) => void;

/** A command that reads before it answers its exit code. */
export type LaterCommand = () => Promise<number>;

/** Builds what `capture` reads and writes with, when it is asked for. */
export type CaptureHost = () => CaptureDependencies | Promise<CaptureDependencies>;

/** Builds what `run` reads and runs with, when it is asked for. */
export type LazyRunHost = () => RunHost | Promise<RunHost>;

export type Hosts = Readonly<{ host?: CaptureHost; runHost?: LazyRunHost }>;

/** A plan with the text of its file. */
export type Planned = Readonly<{ plan: RunPlan; planText: string }>;

export type Destination = Readonly<{ out: string | undefined; write: Writer }>;
