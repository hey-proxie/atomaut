/** The state type each tracker ticket of a set of keys has, by key, when the tracker says it. */
export type StateTypes = ReadonlyMap<string, string | undefined>;

/** A step a test runs while the board's log is captured. */
export type CapturedAct = () => Promise<void>;

/** The function that puts back the stderr a test captured. */
export type Restore = () => void;
