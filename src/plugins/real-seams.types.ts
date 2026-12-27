import type { ExecOptions } from "./manifest.types.ts";
/** The `signal` field of an exec result, left out when no signal stopped the program. */
export type SignalField = { signal?: string };

/** The failure of an async exec: the error code and signal it was killed with, on top of the Node error. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- Node's execFile error has signal null when the program exited with none, and no signal key at all when it never started (spawn ENOENT)
export type ExecFailure = NodeJS.ErrnoException & { killed?: boolean; signal?: NodeJS.Signals | null };

/** A check that runs with a stand-in shim of the program under test; it may be awaited. */
export type StandInCheck<Shim> = (shim: Shim) => void | Promise<void>;

/** What an async exec answered: the file it ran and its error, if any, with its output. */
export type ExecAsyncOutcome = { file: string; error: Error | null; stdout: string; stderr: string };

/** A program to start on the program thread. */
export type ElsewhereRun = { file: string; commandArguments: readonly string[]; options: ExecOptions; environment: NodeJS.ProcessEnv };
