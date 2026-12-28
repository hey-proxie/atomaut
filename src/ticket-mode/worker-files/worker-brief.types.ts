import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";

/** A ticket and the files it was given. */
export type TicketAttachments = { ticket: Ticket; attachments: string[] };

/** A ticket as a test describes it: its key, state, status and pull requests. */
export type TicketSnapshot = { key: string; state: string; status: string; pulls: Record<string, "open" | "merged" | "closed"> };

/** Whether a brief is given the design tools. */
export type DesignToolsOption = { designTools?: boolean };

/** Whether a brief captures its output. */
export type CaptureOption = { capture?: boolean };

/** Which step of a stack a ticket is at, and its pull requests. */
export type StepPosition = { step: number; of: number; prs: string[] };

/** A step position that has been counted. */
export type StepPositionCounted = { step: number; of: number; prs: string[]; counted?: true };
