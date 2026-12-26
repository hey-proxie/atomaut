import type { spawn } from "node:child_process";

/** The options of a test child: whether it ignores SIGTERM. */
export type TestChildOptions = { ignoreTerm?: boolean };

/** A group leader and the program it started: the leader's child handle, and the program's process id. */
export type LeaderWithProgram = Readonly<{ leader: ReturnType<typeof spawn>; program: number }>;
