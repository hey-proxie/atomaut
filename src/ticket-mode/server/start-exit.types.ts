/** Writes one line of text, such as a log line or a refusal. */
export type LineSay = (line: string) => void;

/** Receives the error that stopped a server from listening. */
export type ListenFailureHandler = (error: Error) => void;
