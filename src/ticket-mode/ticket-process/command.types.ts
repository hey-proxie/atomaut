import type { ProcessMachine } from "./machine.types.ts";
import type { Owned } from "./owner.types.ts";
import type { ProcessSpec } from "./record.types.ts";

/** What the command reads and does. */
export type ProcessDependencies = Readonly<{ env: NodeJS.ProcessEnv; cwd: string; stateDir: string; machine: ProcessMachine; out: (line: string) => void; err: (line: string) => void }>;

/** One call: what it acts through, its arguments after the verb, and the ticket it acts for. */
export type Call = Readonly<{ deps: ProcessDependencies; argv: readonly string[]; owned: Owned }>;

/** A verb of the command: it does what the call asks and answers the exit code. */
export type Verb = (call: Call) => Promise<number>;

/** A process to start: its folder, what is recorded of it, and the refusal of a folder the caller named. */
export type Startable = Readonly<{ dir: string; spec: ProcessSpec; refuseFolder?: () => void }>;

/** The options of one run of the command in a test: what the machine, the start and the environment are changed to. */
export type RunOptions = Readonly<{ over?: Partial<ProcessMachine>; launchedAs?: "running" | "failed"; env?: NodeJS.ProcessEnv }>;

/** A process as `list --json` shows it: its name and its status. */
export type ListedProcess = { name: string; status: string };
