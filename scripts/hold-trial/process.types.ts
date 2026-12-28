import type { ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";

import type { Kept, Paths } from "./hold-trial.types.ts";

export type Board = ChildProcessByStdio<null, Readable, Readable>;
export type Running = Readonly<{ board: Board; output: Kept; paths: Paths; seconds: number }>;
