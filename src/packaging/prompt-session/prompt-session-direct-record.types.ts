/** What `muteStreams` returns: the standard error gathered so far, and the call that puts both streams back. */
export type StreamMute = { captured: () => string; restore: () => void };

/** The two process streams as the tests reach them, so that their writers can be swapped. */
export type WritableStreams = { stdout: { write: unknown }; stderr: { write: unknown } };

/** The body of a test that runs in a fresh ledger directory, given the queue file and the direct-record file. */
export type LedgerDirectoryBody = (queue: string, direct: string) => void;
