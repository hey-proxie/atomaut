import type { TerminalRun } from "../remote-access/terminal-pair.types.ts";
/** A run that has ended, as the instance answers a worker link's terminal (`terminal-pair.ts` `terminalRunOf`). */
export type EndedRun = Extract<TerminalRun, { state: "ended" }>;
