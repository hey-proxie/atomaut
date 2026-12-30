import type { CodeRepository, Tracker } from "../project/project-config.types.ts";

/** The parts of a declaration that {@link declarationFrom} builds the declaration from. */
export type DeclarationParts = { parsed: Record<string, unknown>, source: string, tracker: Tracker[], code: CodeRepository[] };

/** An entry of a declaration's list, identified by its key. */
export type KeyedEntry = { key: string; };

/** Reads one entry of a declaration's list, given the entry and where it sits. */
export type EntryReader<T> = (entry: Record<string, unknown>, at: string) => T & KeyedEntry;

/** One list of a declaration, as {@link readList} reads it. */
export type ListSource<T> = { declaration: Record<string, unknown>, listName: string, source: string, readEntry: EntryReader<T> };

/** One entry of a declaration's list, as {@link readListEntry} reads it, with the keys read so far. */
export type ListEntrySource<T> = { entry: unknown, index: number, listName: string, source: string, readEntry: EntryReader<T>, seen: Set<string> };
