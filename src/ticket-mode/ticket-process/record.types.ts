import type { TicketProcessStep } from "../queue/run-log.types.ts";

/** What was asked for: the command and where it runs, its ports, its health address, the names of the variables it is given, and when it must end. */
export type ProcessSpec = Readonly<{
  name: string;
  command: readonly string[];
  dir: string;
  ports: readonly number[];
  health: string | null;
  env: readonly string[];
  limit: string;
  startedAt: number;
  deadline: number;
}>;

/** How a process is: the first three while it lives, the others once it has ended. */
export type ProcessStatus = LiveStatus | "stopped" | "ended" | "failed" | "limit";

/** The statuses a process has while it lives. */
export type LiveStatus = "starting" | "running" | "retrying";

/** Its state now. `begun` is when its unit was last started, and tells one start of a name from the next. `detail` says why, and is empty when there is nothing to say. */
export type ProcessState = Readonly<{ status: ProcessStatus; begun: number; at: number; failures: number; detail: string }>;

/** What the board last logged of a process: which start of it, and which step. */
export type BoardNote = Readonly<{ begun: number; step: TicketProcessStep }>;

/** One process as its files hold it, with the ticket it belongs to and its folder. */
export type ProcessRecord = Readonly<{ key: string; dir: string; spec: ProcessSpec; state: ProcessState; note: BoardNote | null }>;

/** What was read of every ticket's processes: the records, and why those of a ticket could not be read, by its key. */
export type AllRecords = Readonly<{ records: readonly ProcessRecord[]; unreadable: ReadonlyMap<string, string> }>;

/** A read of a file or folder, which may throw. */
export type Reading<T> = () => T;

/** {@link Reading}, off the calling thread. */
export type AsyncReading<T> = () => Promise<T>;
