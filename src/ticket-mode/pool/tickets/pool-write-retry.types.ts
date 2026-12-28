// @ts-check

import type { createFakeTracker } from "../../../plugins/fakes/tracker.ts";
import type { Outcome } from "../../queue/queue-entries-and-outcomes.ts";

/** What one try of a write does: it fails when it throws, or it answers with a text. */
export type WriteAttempt = (tryNumber: number) => string | undefined | Promise<string | undefined>;

/** The options of a run the write-retry tests end done. */
export type DoneRunGiven = { tickets?: Record<string, unknown>; tracker?: ReturnType<typeof createFakeTracker> };

/** The done outcome a worker writes in these tests: its reason, and the evidence it gives. */
export type DoneOutcome = { reason: string; evidence: string[] };

/** An outcome a person is asked about, which the write-retry tests read. */
export type NeedsHumanOutcome = Extract<Outcome, { kind: "needs-human" }>;

/** The part of an outcome that names its escalation, when it has one. */
export type EscalationRead = { escalation?: string };
