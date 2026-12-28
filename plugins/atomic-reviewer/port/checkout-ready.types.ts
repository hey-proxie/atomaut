/** Where the ready records are kept, and who is told that one could not be written. */
export type ReadyStore = Readonly<{ stateDir: string; log: (line: string) => void }>;

/** A seat's checkout that is ready: the seat's label and the commit it is at. */
export type ReadyCheckout = Readonly<{ label: string; head: string }>;

/** What a record holds. */
export type ReadyRecord = Readonly<{ head?: string }>;

/** Told why a record could not be written or removed. */
export type Say = (reason: string) => void;
