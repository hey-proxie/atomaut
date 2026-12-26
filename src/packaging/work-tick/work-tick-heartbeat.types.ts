/** A tracker a heartbeat is written for: its key, and the repository it is in. */
export type TrackerRef = { key: string; repo: string };

/** Receives the text written to stderr. */
export type TextSink = (text: string) => void;

/** The work a test runs while stderr is redirected. */
export type TestStep = () => void;
