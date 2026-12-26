import type { TicketHold } from "../ticket-mode/worktree-ready/worktree-hold.types.ts";
/** The ticket hold, and the notice that says why it is or is not in force. */
export type TicketHoldReading = { hold: TicketHold; notice: string | null; };

/** The canary file as read: its flags, and its samples, which this code does not read. */
export type CanaryContents = { flags?: Record<string, { on?: boolean; } | undefined>; samples?: unknown; };
