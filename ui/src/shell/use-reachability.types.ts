/** Whether the connection shown was unreachable and is reached now: the "reached over SSH again" banner. */
export type Reachability = Readonly<{ reconnected: boolean }>;

/** Reads the page's data again, once the connection is reached again. */
export type OnRecover = () => void;
