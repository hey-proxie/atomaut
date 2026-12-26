// @ts-check
/** The types the event readers of the board's checks use: the specs each event reader judges, and what they pass. */
import type { CheckRecord } from "../checks.ts";
import type { RunEvent } from "../../queue/run-log.ts";
import type { ObserveSpec, WindowedSpec } from "./watch-model.types.ts";

/** Whether a check's change is in a release installed on this host. */
export type CheckInstalled = (check: CheckRecord) => boolean;

/** The `ci-history` spec of a windowed check. */
export type CiHistorySpec = Extract<WindowedSpec, { kind: "ci-history" }>;

/** A check that the facts pass, with the evidence they pass it with. */
export type ObservedCheck = { id: string; evidence: string };

/** The `sweep-ticket` spec of a check. */
export type SweepTicketSpec = Extract<ObserveSpec, { kind: "sweep-ticket" }>;

/** The `review` spec of a check. */
export type ReviewSpec = Extract<ObserveSpec, { kind: "review" }>;

/** The `queue-merge` spec of a check. */
export type QueueMergeSpec = Extract<ObserveSpec, { kind: "queue-merge" }>;

/** The `wake` spec of a check. */
export type WakeSpec = Extract<ObserveSpec, { kind: "wake" }>;

/** A `wake` event of a run's log. */
export type WakeLogged = Extract<RunEvent, { kind: "wake" }>;
