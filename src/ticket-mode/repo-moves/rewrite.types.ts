/** The publish run's pull requests, as a test reads them off the queue. */
export type PublishedPulls = Readonly<{ prs: unknown }>;

/** The states a pull request entry holds, by address, as a test reads them off the queue. */
export type PullStatesEntry = Readonly<{ pullStates: Record<string, string> }>;
