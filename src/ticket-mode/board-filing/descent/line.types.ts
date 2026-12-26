import type { Descent } from "../ledger.types.ts";

/** What the walk reads: the ledger's lines, and a ticket's description (null when the tracker has no such ticket). THROWS when the tracker cannot be asked. */
export type LineReads = Readonly<{ descent: Readonly<Record<string, Descent>>; read: (key: string) => Promise<Readonly<{ description: string }> | null> }>;
