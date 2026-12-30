/**
 * The exit status of a run, from how its command closed.
 */
import { constants as osConstants } from "node:os";

const SIGNAL_EXIT_BASE = 128;

/** The shell's convention for a command that closed: its `code`, or 128 plus the number of the `signal` that ended it. */
export const exitStatus = (code: number | null, signal: NodeJS.Signals | null): number => (signal ? SIGNAL_EXIT_BASE + (osConstants.signals[signal] ?? 0) : (code ?? 1));

/** The status of a command that was ended at the ceiling: its own `status`, but never 0, since one that exits 0 on the `SIGTERM` did not pass. */
export const endedStatus = (status: number): number => status || SIGNAL_EXIT_BASE + osConstants.signals.SIGTERM;

/** The status of a run that was told to end by `signal`: the shell's 128 + the signal's number. */
export const signalStatus = (signal: NodeJS.Signals): number => SIGNAL_EXIT_BASE + (osConstants.signals[signal] ?? 0);
