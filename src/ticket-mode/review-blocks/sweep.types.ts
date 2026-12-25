import type { Blocked } from "../reviewer-port/reviewer-memory-file.types.ts";

/** A blocked review and the ticket whose run holds its pull request, or null for none. */
export type HeldBlock = Readonly<{ blocked: Blocked; ticket: string | null }>;

/** The holder of a blocked review and the time it is judged at. */
export type BlockedAt = Readonly<{ ticket: string | null; now: number }>;

/** A pull request whose review is blocked: its url, its head, the ticket holding it, and whether its reviewer started. */
export type BlockedPull = Readonly<{ url: string; head: string; ticket: string | null; started: boolean }>;
