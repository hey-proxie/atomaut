/** A row in the fake tracker of the duplicate-title tests: its number, its title and whether it is open or closed. */
export type TrackerRow = { number: number; title: string; state: "OPEN" | "CLOSED" };

/** The result of one filing run: its exit code and what it wrote to stderr. */
export type FilingResult = { code: number; stderr: string };

/** A stderr capture: the text written so far, and the call that puts stderr back. */
export type StderrCapture = { text: () => string; restore: () => void };

/** A filing run that returns its exit code. */
export type ExitCodeRun = () => number;
