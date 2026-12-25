import type { CallLedger } from "../../../src/ticket-mode/outside-calls/call-outcomes.types.ts";

/** The seams a test gives the Linear source in place of its defaults: waits, ledger, attempt time, state folder, log and clock. */
export type BoardSeams = Readonly<{ sleep?: (ms: number) => Promise<void>; ledger?: CallLedger; attemptMs?: number; stateDir?: string; log?: (line: string) => void; now?: () => number }>;

/** The body of a GraphQL request: its query text. */
export type QueryBody = { query: string };

/** The call count a test reads back from the file doctor reads: how many calls were made and how many failed. */
export type CallCountFile = { calls: number; failures: number };

/** A check of a server that never answers, given the port it listens on. */
export type SilentServerCheck = (port: number) => Promise<void>;
