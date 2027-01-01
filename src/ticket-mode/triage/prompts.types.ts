/**
 * Types of `prompts.ts`.
 */
import type { Checked, Note, OpenTicket } from "./triage.types.ts";

export type JudgedNote = Readonly<{ note: Note; verdict: Checked }>;

export type SecondAsk = JudgedNote & Readonly<{ goal: string }>;

export type GroupingAsk = Readonly<{ goal: string; notes: readonly JudgedNote[]; openTickets: readonly OpenTicket[] }>;
