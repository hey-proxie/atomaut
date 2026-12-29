import type { madeUpDesk } from "../../ticket-mode/jobserver/desk.test.support.ts";
import type { Pressure } from "./suite-board.test.support.types.ts";

/** Ends a suite that was started. */
export type End = () => Promise<void>;

/** A served made-up desk, its slot folder, the host file and socket its runs ask it by, the order they started in, and how to end each. */
export type Board = ReturnType<typeof madeUpDesk> & Pressure & Readonly<{ slots: string; hostFile: string; socket: string; order: string[]; ends: End[] }>;

/** The status of a suite's command, once it has been started. */
export type Running = { status?: Promise<number> };

/** A suite that asks: the pid of its lease, its name and memory, the files that end it and say it ran, the reasons it was told it waits, and its command. */
export type Asked = Readonly<{ pid: number; name: string; gigabytes: number; release: string; ran: string; waits: string[]; running: Running }>;

/** A suite of a test: the pid of its lease, why it was told it waits, how to end it, and whether it runs. */
export type Suite = Readonly<{ pid: number; waits: string[]; end: End; isRunning: () => boolean }>;

/** How a run of named files ended: its process id, its exit code or the signal that ended it, and what was written to its stderr. */
export type NamedEnd = Readonly<{ pid: number | undefined; code: number | null; signal: NodeJS.Signals | null; stderr: string }>;
