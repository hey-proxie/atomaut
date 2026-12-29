import { type PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { OverlongCheck, Overrun, RerunRecord } from "../board-view/check-rerun-record.types.ts";
import { type CheckHead } from "../board-view/view-types-and-filters.ts";

/** The head of a check the overrun step looks at, with its rerun record. */
export type OverrunHead = CheckHead & Readonly<{ rerun: RerunRecord & Readonly<{ overrun: Overrun }> }>;

/** A check that ran over its time, as the overrun step found it. */
export type OverrunFound = Readonly<{ head: string; overdue: readonly OverlongCheck[]; now: number }>;

/** What a read of a stopped run's checks came to. */
export type StopRead = Readonly<{ read: Pick<PullFeedback, "failing" | "failures" | "pendingRequired" | "running" | "cancelled">; now: number; busy: boolean | "unread" }>;

/** One step of stopping an overrun run. */
export type StopStep = "cancel" | "ask-busy" | "wait" | "stuck" | "passed" | "failed" | "rerun" | "round";

/** The record a head has, and the failure a later record of it answers. */
export type HeldHead = Readonly<{ known: CheckHead | undefined; head: string; answeredTo: number }>;
