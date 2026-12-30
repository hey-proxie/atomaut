import type { LineWriter } from "../replies/reply-cli.types.ts";

/** The window a reading covers: its start and its end, in milliseconds. */
export type ReadingWindow = { since: number; until: number; };

/** The options a measure run is given: the home it reads under, the clock, and where its lines go, each optional. */
export type MeasureOptions = { home?: string; env?: Readonly<Record<string, string | undefined>>; now?: () => number; out?: LineWriter; err?: LineWriter; };

/** What a run reads from and writes to: the home, the clock, and the two output streams. */
export type ReadingHost = { home: string; env: Readonly<Record<string, string | undefined>>; now: () => number; out: LineWriter; err: LineWriter; };

/** Tells whether an instant falls in the window a reading covers. */
export type InWindow = (instant: number) => boolean;

/** The asks of a window: sent, answered, withdrawn, and refused by the brief rule with a count for each reason. */
export type AskTotals = { sent: number; answered: number; withdrawn: number; refused: Record<string, number>; };

/** A reading of a window that holds no line: it says only that the window is empty. */
export type EmptyReading = { empty: true; };

/** A reading of a window that holds lines: its messages, its asks, and its hand-fixes. */
export type FilledReading = { empty: false; messages: ConversationLine[]; asks: AskTotals; handFixes: number; };

/** What a reading of a window gives: an empty reading, or a filled one. */
export type MeasureReading = EmptyReading | FilledReading;

/** One message the chairman sent that `converse` took: its ref, when it was received, and how long it took to acknowledge and to answer. */
export type ConversationLine = { messageRef: string; receivedAt: number; acknowledgedAfter: number | null; answeredAfter: number | null; };

/** The instants of each ask event: sent, answered and withdrawn. */
export type AskEvents = { sent: number[]; answered: number[]; withdrawn: number[]; };

/** The open asks, and the instants of their events, as the ledger is counted. */
export type AskCount = { open: Map<string, boolean>; events: AskEvents; };

/** The parts of an inbound message a test writes to the ledger: its ref, its update, when it arrived, and how its acknowledgement went. */
export type InboundParts = { ref: string; update: number; receivedAt: string; ackAfterMs: number | null; verdict?: string; more?: Record<string, unknown>; };

/** What a command run in a test gave back: its exit code, and what it wrote to each stream. */
export type MeasuredRun = { code: number; out: string; err: string; };
