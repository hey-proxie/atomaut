import type { ChildProcess } from "node:child_process";

/** The loops of the host test: their process and the slice their scope is in. */
export type Loops = Readonly<{ child: ChildProcess; slice: string }>;
