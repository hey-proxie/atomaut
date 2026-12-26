/** The text written to each of the two streams while a run was redirected: stdout and stderr. */
export type CapturedStreams = { out: string[]; err: string[] };

/** A step that is run while the streams are redirected. */
export type RedirectedRun = () => void;

/** Puts back the stream a redirect replaced. */
export type Restore = () => void;
