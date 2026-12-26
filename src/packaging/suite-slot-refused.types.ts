/** How one `rstest run` ended: its exit status, or none when it was killed, and what it printed. */
export type RstestRun = { status: number | null; output: string };

/** Ends one process this file left running. */
export type Ending = () => void;

/** The refusal a child process reported. */
export type RefusalReport = { refusal: string };

/** What a child process reported after a refusal: the refusal, the slot variable and how many locks it found held. */
export type RefusalCheck = { refusal: string; variable: string | null; locked: number };

/** What a child process reported after two loads: the first and second outcome, the slot variable and its niceness. */
export type TwoLoads = { first: string; second: string | null; variable: string; nice: number };
