import type { ChildProcess } from "node:child_process";

/** A shipping host in a folder of its own: its `dir`, the recorded session process, and a `login` that runs the release script with a command. */
export type Shipper = { dir: string; session: ChildProcess; login: (command?: string) => { status: number | null; stdout: string; stderr: string } };
