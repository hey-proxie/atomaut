/**
 * What `ticket:remote-info` prints: the remote instance's port, its key, and its terminal address template or null.
 * The remote key stays in this process's memory: it is never on a command line, in a log line, or in an answer to the page.
 */
export type RemoteInfo = Readonly<{ port: number; key: string; terminal: string | null }>;
