/** A refusal of a seat's order that is a wait, not a fault: its key, its reason, its line, and the limit it is held to, with what that limit is for. */
export type BusyRefusal = { key: string; reason: string; line: string; limitMs: number; limitFor: string; };

/** What a tick says about its refusals: the waits, the undelivered orders, and a summary when any is a fault. */
export type RefusalReport = { deferred: string[]; undelivered: string[]; summary: string | null; };

/** Gives each key's wait so far, in ms. */
export type AgeReader = (keys: string[]) => Map<string, number>;

/** The refusals of a tick, split into the waits that are busy and the faults. */
export type SplitRefusals = { busy: BusyRefusal[]; faults: string[]; };
