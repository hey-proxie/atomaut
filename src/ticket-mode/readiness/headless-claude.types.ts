// @ts-check
import type { ExecResult } from "../../plugins/manifest.ts";

/** The model a headless run asks, the most it may spend in dollars, and how long it may run before it is cut. */
export type ClaudeBounds = Readonly<{ model: string; maxBudgetUsd: number; timeoutMs: number }>;

/** The options a headless run is started with: how long it may take, the folder it starts in, its prompt on stdin, and its environment. */
export type HeadlessExecOptions = { timeoutMs: number; cwd: string; input: string; env: Readonly<Record<string, string>> };

/** The function that runs a command, given its file, its arguments and its options, and answers with its result. */
export type HeadlessExec = (file: string, commandArguments: readonly string[], options: HeadlessExecOptions) => Promise<ExecResult>;

/** The question a headless run is asked: the prompt, and the answer it gives back. */
export type HeadlessAsk = (prompt: string) => Promise<ExecResult>;
