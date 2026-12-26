import type { Step } from "./auto-arm-stack-merge.test.support.types.ts";

/** One answer of the stub `gh`: what it prints, what it says on stderr and how it exits. */
export type Answer = { stdout?: unknown, stderr?: string, exit?: number };

/** The stub's answers keyed as the stub reads them; a list is consumed in order. */
export type Table = Record<string, Answer | Answer[]>;

/** What one run of the arming step left: its exit status, its output, the `gh` calls it made and the step's output file. */
export type Outcome = { status: number | null, out: string, calls: string[], outputs: string };

/** The arguments of one run in a directory of its own: the directory, the step, its answers and the variables set on top. */
export type RunInDirectoryArguments = { directory: string, step: Step, table: Table, extraEnvironment: Record<string, string> };

/** The parts of the workflow the relay test reads: its triggers and the condition of the relay job. */
export type RelayWorkflow = { on: { pull_request: { types: string[] } }, jobs: Record<string, { if?: string }> };
