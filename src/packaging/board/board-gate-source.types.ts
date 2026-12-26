/** A gate's record as the project committed it: the command it ran, when, what it printed, and who reported it when that is known. */
export type GateRecord = { command: string; at: string; output: string; reportedBy?: string };

/** One line of a gate's output that carries a verdict, read for its text. */
export type VerdictLine = { line: string };
