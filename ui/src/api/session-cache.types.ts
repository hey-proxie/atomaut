/** A kept answer, and when it was read (milliseconds since the epoch). */
export type Kept<T> = Readonly<{ data: T; readAt: number }>;

/** The `readAt` field of a value read from the tab's storage, if it has one. */
export type ReadAtHolder = { readAt?: unknown; };

/** Gives the storage the tab reads, for a test. */
export type StorageGetter = () => Storage;

/** The assertions a test runs against the storage. */
export type Assertions = () => void;
