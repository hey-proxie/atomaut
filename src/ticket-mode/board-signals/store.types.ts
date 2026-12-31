import type { BoardSignalKind, BoardSignalSource } from "./store.ts";

/**
 * One signal: its kind, the ticket it is about (null for the board itself), why in the board's words, since when (ms, or null), and what acts on it. `target` (A11-552, shared with A11-554) is what the signal is about, for a source to
 * dedupe on: a pull request's address, or a run's ticket key. A source that sets none is matched on its key and its words; a file written before the field existed reads as one that sets none.
 * `lane` (HEY-635) is set by a source whose item is a person's although its kind is only watched.
 */
export type BoardSignal = Readonly<{ kind: BoardSignalKind; key: string | null; reason: string; since: number | null; act: string; target?: string; lane?: "needs-you" }>;

/** The file: each source's signals. */
export type BoardSignalsFile = Readonly<Partial<Record<BoardSignalSource, readonly BoardSignal[]>>>;

/** A test's body, run with a fresh directory. */
export type DirectoryBody = (directory: string) => void;

/** A test's body, run with a fresh directory, and awaited. */
export type DirectoryBodyAsync = (directory: string) => Promise<void>;
