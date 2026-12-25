/**
 * Types of `house-notes.ts`: the inputs the notes are written from, and what is done about each note.
 * @module
 */
import type { Env as Environment } from "../paths.types.ts";
import type { NoteKey } from "./house-notes.ts";

/** What the house notes do: each file to write, the `tickets` keys to set, and one line per note saying what was done. */
export type HouseNotes = Readonly<{ writes: readonly Readonly<{ path: string; text: string }>[]; keys: Readonly<Partial<Record<NoteKey, string>>>; lines: readonly string[] }>;

/** The inputs the house notes are written from: the environment and home the agent-org home is found from, the `tickets` keys already named, the file checks and reads, and the profile's own notes. */
export type HouseNotesInput = Readonly<{
  env: Environment; home: string; keys: Readonly<Record<string, unknown>>; exists: (path: string) => boolean; read: (path: string) => string;
  profile?: Readonly<Partial<Record<"worker" | "review", string>>>;
}>;

/** What is done about one note: the line that says it, and the file to write when it is written. */
export type NoteDone = Readonly<{ key: NoteKey; line: string; write?: Readonly<{ path: string; text: string }> }>;
