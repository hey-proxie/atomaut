// @ts-check
/** What `remoteInfo` is asked for: whether its stdout is a terminal. */
export type RemoteInfoOptions = { toTerminal: boolean };

/** Reads the board key from the file at a path. */
export type KeyReader = (path: string) => string;
