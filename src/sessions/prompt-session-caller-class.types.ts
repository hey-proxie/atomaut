/** The options of one order a caller-class test sends: its sender, the seat's status, and where the append goes. */
export type SendOptions = { sender?: string | null; status?: string; append?: (path: string, data: string) => void };
/** A ledger entry, read for the class it is recorded under. */
export type ClassKeyed = { classKey: string; };
