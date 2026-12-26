/** The result of one run of the door in the mint tests: its exit status, its standard error, how many `pr review` calls it made, and the memo's state at each. */
export interface MintDoorRun { status: number | null; stderr: string; reviewCalls: number; memoAtCall: string[] }

/** What the mint test writes before the door runs: the run's directory and its token directory. */
export interface MemoAndVerdictRequest { directory: string; tokens: string }
