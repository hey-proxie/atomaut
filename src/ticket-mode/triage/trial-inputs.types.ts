/**
 * Types of `trial-inputs.ts`: what the files of a sorting by hand hold.
 */
import type { Note, NoteMember } from "./triage.types.ts";

export type StoredNote = Pick<Note, "id" | "severity"> & Readonly<{ members: readonly NoteMember[] }>;

export type HandVerdict = Readonly<{ id: string; verdict: string }>;
