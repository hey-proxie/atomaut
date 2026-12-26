/** Whether the wait it is polling is over. */
export type UntilDone = () => boolean;

/** One round of the wait: what to do before the next look. */
export type UntilStep = () => Promise<void>;
