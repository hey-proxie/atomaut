import type { RollingCount } from "./rolling-count.types.ts";

/** The services whose calls the ledger counts: the tracker plugin's calls, the code host's `gh` calls that loop runners make, and the herdr program's. */
export type CallService = "linear" | "github" | "herdr";

/** One service's calls over the window: how many, how many failed, and the failures per 100 calls to one decimal place (0 when there were no calls). */
export type CallFigure = Readonly<{ calls: number; failures: number; failuresPer100: number }>;

/** Every service's figure, by service. */
export type CallFigures = Readonly<Record<CallService, CallFigure>>;

/** When the last call to a service succeeded and when the last failed, in the ledger's clock: undefined for a kind that has not happened in the window (A11-399). */
export type LastCalls = Readonly<{ ok?: number; failed?: number }>;

/** The times of a service's last good and last failed call, as the ledger keeps them: undefined when none has happened. */
export type LastTimes = { ok?: number; failed?: number };

/** A clock: the time in milliseconds now. */
export type Clock = () => number;

/** One attempt of a call: the response it makes, or the throw it ends in. */
export type Attempt = () => Promise<Response>;

/** The counts of each service: its calls and its failures, each over the window. */
export type ServiceCounts = Record<CallService, { calls: RollingCount; failures: RollingCount }>;

/** A call to count and observe, as `recordCall` takes it. */
export type RecordCall = { ledger: CallLedger; service: CallService; didFail: boolean };

/** A call to count, as `countCall` takes it. */
export type CountCall = { counts: ServiceCounts; service: CallService; didFail: boolean };

/** A call that failed or did not, as a test of the network's state reads it. */
export type FailedCall = { failed: boolean };

/**
 * A ledger of calls. A call is counted once however often it is tried, as failed only when it failed for good, and each retry is only observed.
 */
export type CallLedger = Readonly<{
  /** Counts one call to `service`, and whether it failed. */
  record: (service: CallService, didFail: boolean) => void;
  /** Notes that a call to `service` just succeeded or failed without counting it: an attempt that is tried again, or one inside an outage already counted. It moves {@link CallLedger.lastCalls} and nothing else (A11-345). */
  observe: (service: CallService, didFail: boolean) => void;
  /** Counts one call to `service`, and whether it failed, without moving {@link CallLedger.lastCalls}: a call that ended with no attempt of its own, refused by the breaker after its last attempt was observed (A11-345). */
  count: (service: CallService, didFail: boolean) => void;
  figures: () => CallFigures;
  /** When the last good and the last failed call to `service` were made, within the window. */
  lastCalls: (service: CallService) => LastCalls;
}>;
