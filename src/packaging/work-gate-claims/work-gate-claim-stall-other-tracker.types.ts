/** The arguments of one by-label read of the code host, as the fake answers it. */
export type ByLabelRead = { label: string; state: string };

/** The run the by-label read is given, which records the repository it was aimed at. */
export type TrackerRun = (arguments_: string[], repository?: string) => string;
