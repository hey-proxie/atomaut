import type { LedgerEntry } from "./index.types.ts";
/** `used` is the pool's own used points (`limit - remaining`, agent-org#1420), when the caller has them; the sentence states them beside the ledger's total. */
export type SpenderQuestion = { ledgers: readonly string[]; login: string; appRoles?: readonly string[]; now?: number; read?: (path: string) => string; used?: number };

/** The points one spender's calls counted, split by how the pool settled them. */
export type Counted = { read: number; shared: number; floor: number; unplaced: number; };

/** Reads one file's text, by its path. */
export type ReadText = (path: string) => string;

/** The options of the spender sentence: the clock, and the reader of a ledger's text. */
export type SpenderPhraseOptions = { now?: number; read?: ReadText };

/** The question a top-spender answer is asked: the account and resource, the clock, and the window it covers. */
export type SpenderQuery = { account?: string; resource?: string; now?: number; windowMs?: number; };

/** The biggest spender in a window: its caller and command, its points, its share and the total, with the counts it settled by when it has them. */
export type SpenderAnswer = { caller: string; command: string; points: number; share: number; total: number; counted?: Counted; };

/** What reading the ledgers gave: their lines, and the paths that could not be read. */
export type LedgerReading = { entries: LedgerEntry[]; unread: string[]; };
