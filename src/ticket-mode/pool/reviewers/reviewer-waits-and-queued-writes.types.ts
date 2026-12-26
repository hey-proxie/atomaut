/** Tells whether a queued write is still wanted: false once its run has been stopped. */
export type StillWanted = () => boolean;

/** The note a run gives when its filed tickets were written but not queued, with the reason. */
export type NotQueuedNote = { notQueued: string };

/** Stops the run a fake belongs to, from inside the fake while the board works. */
export type StopRun = () => void;
