/**
 * The types of `start-wait.ts`.
 */

import type { ChildProcess } from "node:child_process";

import type { Stopper } from "./instance.types.ts";
import type { OutputTail } from "./output-tail.ts";

/** The instance and what a start waits on, with the `output` it kept and how to `stop` it. */
export type StartWait = Readonly<{ port: number; uiPort: number; instance: ChildProcess; output: OutputTail; stop: Stopper }>;

/** What a start that failed is said with: how long it waited, its last read of the queue, how it ended, its two ports and its output. */
export type StartFailureFacts = Readonly<{ waitedMs: number; lastRead: string; exit: string | null; port: number; uiPort: number; output: string }>;
