/**
 * Types of `held-notes.ts`.
 */
import type { Note } from "../triage.types.ts";

/** A group whose text cannot be read, and why. */
export type Unreadable = Readonly<{ id: string; why: string }>;

export type ReadNote = Readonly<{ note?: Note; unreadable?: Unreadable }>;

export type HeldNotes = Readonly<{ notes: readonly Note[]; unreadable: readonly Unreadable[] }>;
