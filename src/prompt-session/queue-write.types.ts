import type { Unreadable } from "../lib/unreadable.types.ts";
import type { Stance } from "./stance-declaration.types.ts";

/** The roster herdr lists for the seats, or why it could not be read. */
export type RosterListing = { label: string; status: string; }[] | Unreadable;

/** What appendOrder takes. */
export type AppendOrderInput = { label: string; text: string; why: string; agents: RosterListing; path: string; stance: Stance; sender: string | null; fyi?: boolean; };

/** The result of queueing an order: the entry it made, or the exit code of a refusal already printed. */
export type QueueWrite = { entry: { id: string; }; } | { code: number; };

/** What writeQueued takes. */
export type WriteQueuedInput = { label: string; text: string; why: string; path: string; sender: string | null; decision: boolean; fyi: boolean; };

/** What queueRefusalOf takes. */
export type QueueRefusalInput = { label: string; text: string; why: string; agents: RosterListing; path: string; decision: boolean; fyi: boolean; };

/** What undeliverable takes. */
export type UndeliverableInput = { label: string; text: string; why: string; fyi: boolean; };
