/** How one `rstest run` ended: its exit status, or none when it was killed, and what it printed. */
export type RstestRun = { status: number | null; output: string };

/** Ends one process this file left running. */
export type Ending = () => void;

/** The refusal a child process reported. */
export type RefusalReport = { refusal: string };

/** What one child process reported of two loads: the first outcome and what it left behind, the second outcome, the slot variable and its niceness. */
export type TwoLoads = { first: string; refused: { variable: string | null; locked: number; runs: number }; second: string | null; variable: string; nice: number };
