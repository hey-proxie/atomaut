import type { CallLedger } from "../outside-calls/call-outcomes.types.ts";

/** A fault that a scenario turns on and off between the board's passes. */
export type FaultSwitch = { on: boolean };

/** The arguments an operation of the tracker is called with, as the board passes them. */
export type TrackerOperation = (...trackerArguments: unknown[]) => Promise<unknown>;

/** A member of the wrapped tracker, called with the arguments it is given. */
export type TrackerMember = (...givenArguments: unknown[]) => unknown;

/** What `operationOf` keeps: the member it wraps, the tracker it is called on, the fault and the call ledger. */
export type OperationOfInput = Readonly<{ member: unknown; tracker: unknown; fault: FaultSwitch; calls: CallLedger }>;

/** An error that carries an HTTP status as data. */
export type StatusError = Error & { status?: number };
