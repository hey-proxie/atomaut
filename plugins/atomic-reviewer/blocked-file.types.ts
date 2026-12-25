/** Where a blocked file was written: the commit it names and when it was last changed, in milliseconds. */
export type BlockedFileWrite = Readonly<{ head: string; at: number }>;

/** A blocked-file read that the test reads for its `unusable` reason, when there is one. */
export type UnusableBlockedRead = { unusable?: string };
