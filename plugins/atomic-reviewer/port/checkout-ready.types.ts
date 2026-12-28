/** Where the ready records are kept, and who is told that one could not be written. */
export type ReadyStore = Readonly<{ stateDir: string; log: (line: string) => void }>;

/** A seat's checkout that is ready: the seat's label and the commit it is at. */
export type ReadyCheckout = Readonly<{ label: string; head: string }>;
