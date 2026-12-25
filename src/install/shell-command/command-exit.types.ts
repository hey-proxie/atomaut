// @ts-check
/** The types of `command-exit.ts` and its test: the parts of the process the wrapper uses, and the work it runs. */
import type { EventEmitter } from "node:events";

/** The parts of `process` the wrapper uses: its `exit` event, its stderr, and its exit code; a test passes a stand-in. */
export type CommandProcess = { events: Pick<EventEmitter, "on" | "off">; stderr: { write: (text: string) => unknown }; setExitCode: (code: number) => void };

/** The work a command runs, which resolves to the exit code it finished with. */
export type CommandBody = () => Promise<number>;

/** A listener for the process's `exit` event, which is given the exit code. */
export type ExitListener = (code: number) => void;

/** The exit state a stand-in process records: the code it was given, or none. */
export type ExitRecord = { code: number | undefined };
