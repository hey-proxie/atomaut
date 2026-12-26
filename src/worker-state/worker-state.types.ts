/**
 * The types of the worker-state test fixtures: the operations recorded on the fake code host, the stderr capture, and the refusals read from results.
 */

/** One operation `applyBlocked` asked of the code host, without the executor it was handed. */
export type Asked = { op: string; [field: string]: unknown; };

/** The outcome of running the real command with stderr captured: its exit code and what it wrote to stderr. */
export type RunResult = { code: number; stderr: string; };

/** Receives a chunk of text written to stderr. */
export type TextSink = (text: string) => void;

/** The stderr stream as the capture replaces its `write`, and the original kept to restore. */
export type StderrStream = { write: unknown; };

/** A refusal read from a result: the name of the refusal, and why. */
export type RefusalNamed = { refused: string; why: string; };

/** A call the fake code host records: its operation's name and the request it was given, without the executor. */
export type RecordedRequest = { run?: unknown; };

/** The operation of the fake code host that a recorded write is wrapped around. */
export type HostOperation = (request: RecordedRequest) => unknown;
