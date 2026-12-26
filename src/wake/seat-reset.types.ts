
/** The input of the reviewer teardown: the seats, the ledger, and the line writer. */
export type EndAndReportInput = { agents: LiveAgent[]; ledgerPath: string; say: LineWriter };

/** The input of the teardown report: the sessions ended, the ones cleared, and the line writer. */
export type ReportEndingsInput = { ended: string[]; cleared: string[]; say: LineWriter };

/** The input of a pull request's state read: its number and the key of its repository. */
export type PullStateInput = { pr: number; key: string };

/** An order that names the cause it was queued for. */
export type CausedOrder = { causeKey: string; };

/** A parsed order line: the session it is addressed to, its cause key and its prompt. */
export type ParsedOrder = { session: string; causeKey: string; prompt: string; };

/** A handoff that may carry the time it was queued at. */
export type QueuedAt = { queuedAt?: number; };

/** The file reader a delivery count reads its log with. */
export type FileRead = (path: any, encoding: any) => any;

/** The input of one counted line: the counts so far, the last time each was seen, and the line. */
export type CountLineInput = { counts: Map<string, number>; lastAt: Map<string, number>; line: string };

import type { LineWriter, LiveAgent } from "./index.types.ts";