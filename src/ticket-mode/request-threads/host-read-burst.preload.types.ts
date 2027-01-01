import type { ChildProcess } from "node:child_process";

/** Node's start of a child process, which every asynchronous start goes through. */
export type Spawnable = { spawn: (this: ChildProcess, options: unknown) => unknown };
