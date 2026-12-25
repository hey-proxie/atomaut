import type { DecisionUse } from "../decisions/decision-provider.ts";
import type { recordFailures } from "../failures/failure-ledger.ts";

/** One delivery in the wake ledger: when it was written, its cause key and the session it was delivered to (`undefined` when none). */
export type Delivery = { at: number, key: string, session: string | undefined };

/** Whether a delivery is in the gate's ledger: verified, with its recipient, time and cause key, or not, with the reason. */
export type Verdict =
  | { verified: true, session: string, at: number, causeKey: string }
  | { verified: false, reason: string };

/** An order delivered more than once to one holder under one cause key: its session, its cause key and each time it was delivered. */
export type RepeatedOrder = { session: string, causeKey: string, deliveredAt: number[] };

/** The order the gate wakes a seat with: who it is for, its cause key, its cause, the subject and the prompt. */
export type GateOrder = { session: string, causeKey: string, cause: string, subject: string, prompt: string };

/** One delivery as the grouping takes it: its time, its cause key and its session. */
export type GroupedDelivery = { at: number, key: string, session: string };

/** The tick's inputs for the detector: the ledger's path, the switches, the time, and the reader and recorder it uses. */
export type RepeatedOrdersOptions = {
  ledgerPath: string, switches: Partial<Record<DecisionUse, boolean>>, now: number,
  read?: PathReader, record?: typeof recordFailures,
};

/** Reads a file's text from its path. */
export type PathReader = (path: string) => string;
