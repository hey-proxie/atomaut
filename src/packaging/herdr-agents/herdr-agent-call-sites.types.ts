/** What a test's fake herdr has recorded: a function that returns the calls, one list of arguments per call. */
export type CallsRecorder = { calls: () => string[] };

/** The body of a phase of the meter a test runs. */
export type PhaseRun = () => unknown;

/** The herdr runner a test hands to the smoke check: it takes the command's arguments and returns its output. */
export type HerdrRun = (commandArguments: string[]) => string;

/** Puts the clock far in the future, and returns the function that puts it back. */
export type RestoreClock = () => void;
