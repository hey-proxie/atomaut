import type { readFileSync, writeFileSync } from "node:fs";

/** How a ledger's text is read: a reader of a path in an encoding, whose result is the text. */
export type ReadText = (path: string, encoding: BufferEncoding) => unknown;

/** What writing a ledger line takes beside its key: the recipient, and whether the line keeps the cause from being cleared. */
export type LedgerLineOptions = { recipient?: string; noClear?: boolean };

/** What reading the ledger takes: the reader, the clock, and the judgment causes. */
export type ReadLedgerOptions = { read?: ReadText; now?: number; judgment?: Set<unknown> };

/** A cause a wake is still live for: its key and the ledger lines for it, with the clock and the judgment causes. */
export type LiveCause = { key: string; list: number[]; now: number; judgment: Set<unknown> };

/** The files a run-end reading and writing uses: the reader and the writer. */
export type EndedRunsFiles = { read?: typeof readFileSync; write?: typeof writeFileSync };
