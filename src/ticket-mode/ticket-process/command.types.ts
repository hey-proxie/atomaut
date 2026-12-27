import type { ProcessMachine } from "./machine.types.ts";
import type { Owned } from "./owner.types.ts";
import type { ProcessSpec } from "./record.types.ts";

/** What the command reads and does. */
export type ProcessDependencies = Readonly<{ env: NodeJS.ProcessEnv; cwd: string; stateDir: string; machine: ProcessMachine; out: (line: string) => void; err: (line: string) => void }>;

/** One call: what it acts through, its arguments after the verb, and the ticket it acts for. */
export type Call = Readonly<{ deps: ProcessDependencies; argv: readonly string[]; owned: Owned }>;

/** A verb of the command: it does what the call asks and answers the exit code. */
export type Verb = (call: Call) => Promise<number>;

/** A process to start: its folder, and what is recorded of it. */
export type Startable = Readonly<{ dir: string; spec: ProcessSpec }>;

/** How stopping a unit came out: whether it lived, and what its supervisor said of having to kill it, or "". */
export type Stopping = Readonly<{ wasLive: boolean; killed: string }>;

/** Work done while the ticket's processes are locked: it answers what it does. */
export type Task<T> = () => Promise<T>;

/** What a unit's start arguments are read at: the time, and the environment the caller's shell gives. */
export type UnitArgumentsOptions = Readonly<{ now: number; env: NodeJS.ProcessEnv }>;

/** The options of one run of the command in a test: what the machine, the start and the environment are changed to. */
export type RunOptions = Readonly<{ over?: Partial<ProcessMachine>; launchedAs?: "running" | "failed"; env?: NodeJS.ProcessEnv }>;

/** A process as `list --json` shows it: its name and its status. */
export type ListedProcess = { name: string; status: string };
