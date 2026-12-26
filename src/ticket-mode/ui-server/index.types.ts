import type { TerminalRun } from "../remote-access/terminal-pair.types.ts";
/** A run that has ended, as the instance answers a worker link's terminal (`terminal-pair.ts` `terminalRunOf`). */
export type EndedRun = Extract<TerminalRun, { state: "ended" }>;

/** How many times something has happened so far, as a test reads it. */
export type CallCount = () => number;

/** The `code` an instance answers a pairing request with. */
export type PairCode = Readonly<{ code: string }>;
