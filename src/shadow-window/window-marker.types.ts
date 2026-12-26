/** The marker's T0 and the two ends derived from it, as the marker file holds them. */
export type WindowMarker = { t0: string; tEnd: string; hardStop: string; };

/** The paths one invocation writes to, each checked against the live state directory before any read. */
export type WindowWritePaths = { liveDir: string; copyDir: string; recordPath: string; };
