import type { RunEvent } from "../../../../src/ticket-mode/queue/run-log.ts";

/** What the board's push check came to, in words and tone (HEY-188 added the queued and merged steps). */
export type PushCheckStep = Extract<RunEvent, { kind: "push-check" }>["step"];

/** A pull request a run's round approved: its URL and the head it approved. */
export type ApprovedPull = Readonly<{ url: string; head: string }>;
