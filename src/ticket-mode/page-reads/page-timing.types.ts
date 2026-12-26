
/** The cost of one page read in a timing test. */
export type Cost = Readonly<{ path: string; status: number; requests: number; listings: number; wireBytes: number; jsonBytes: number }>;

/** A gate that is opened once, and that a test waits on until it is. */
/** Something a test closes when the scope that holds it ends. */
export type Closable = { close: () => Promise<void> };

export type OpenGate = { opened: Promise<void>; open: () => void };
