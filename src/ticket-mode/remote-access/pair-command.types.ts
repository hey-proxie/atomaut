// @ts-check
import type { TerminalProgram } from "../../install/terminal.types.ts";
import type { ServedPorts } from "../../plugins/contracts/exposure.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";

/** What `ticket:pair` prints: the board's code, the terminal's, or both. */
export type PairMode = "board" | "terminal" | "both";

/** What `terminalPair` reads from this machine: its environment, home directory, and the files and paths it asks about. */
export type TerminalDependencies = Readonly<{
  env: Record<string, string | undefined>;
  home: string;
  read: (path: string) => string | null;
  exists: (path: string) => boolean;
}>;

/**
 * What the exposure says of this board: the ports it serves the page and the terminal on (null when it serves nothing), and the name it answers to (null while it has none). Whether the terminal is served, and under what name, is the exposure
 */
export type Exposed = Readonly<{ ports: ServedPorts | null; name: string | null; terminal: (port: number) => string | null }>;

/** A board's pairing code, and the minutes it lasts. */
export type PairingCode = { code: string; minutes: number };

/** Reads what the exposure says of this board. */
export type ExposedReader = () => Promise<Exposed>;

/** Writes a line of text to one of the terminal's streams. */
export type TextWriter = (text: string) => void;

/** What `runPair` writes, and what it runs. The command's own uses are `process` and `runOnThisTerminal`; a test passes its own. */
export type PairDependencies = Readonly<{
  board: () => Promise<PairingCode>;
  terminal: () => TerminalDependencies;
  /** Runs the plugin's program with its output on this terminal, and answers its exit status once it has exited. */
  run: (program: TerminalProgram) => Promise<number>;
  /** What the exposure says of this board. Asked once, and only the name is read from the machine, and only when the exposure serves the terminal. */
  exposed: ExposedReader;
  out: TextWriter;
  err: TextWriter;
}>;

/** What `unservedStatus` is given: the mode, the settings, what the exposure says, the dependencies and the board's status. */
export type UnservedStatusOptions = Readonly<{ mode: PairMode; settings: TicketSettings; exposed: Exposed; dependencies: PairDependencies; status: number }>;

/** What `terminalCodeStatus` is given: the terminal's port, the settings, what the exposure says, the dependencies and the board's status. */
export type TerminalCodeOptions = Readonly<{ port: number; settings: TicketSettings; exposed: Exposed; dependencies: PairDependencies; status: number }>;

/** A terminal program as the command reads it: the arguments it runs with. */
export type ProgramArgv = { argv: string[] };

/** A terminal program as the command reads it: the variables it runs under. */
export type ProgramEnvironment = { environment: Record<string, string> };

/** A request the test's stand-in board page was asked: its address and its init. */
export type AskedRequest = { url: string; init?: RequestInit };

/** Whether the test's instance serves the tailnet exposure. */
export type ServedOption = { served: boolean };

/** A program the test's stand-in terminal ran: its arguments, its working directory and its environment. */
export type RanProgram = { argv: string[]; cwd: string; env: Record<string, string> };

/** What the test's `pairDependencies` is given: the dependencies to replace, by name, and what the exposure reports. */
export type PairDependencyOptions = Readonly<{ over?: Partial<PairDependencies>; exposed?: Exposed }>;
