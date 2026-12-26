/** The types of completion-heartbeat.ts. */

/** A declared tracker, by the repository it names. */
export type TrackerRepository = { repo: string; };

/** Reads the declared trackers. */
export type TrackerReader = () => readonly TrackerRepository[];

/** One heartbeat write: the completion's epoch milliseconds, and the repository it is written in. */
export type HeartbeatWrite = { at: number; repo: string; };
