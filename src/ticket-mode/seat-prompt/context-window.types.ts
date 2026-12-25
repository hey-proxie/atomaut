/** The reads of a transcript file: its whole text, and its head, which says whose it is. */
export type TranscriptReader = { readText: (file: string) => string; readHead: (file: string) => string; };

/** The last turn of a session in a transcript: its cache read, in tokens, and its model. */
export type LastTurn = { cacheRead: number; model: string };

/** What a standing seat's window does before its order: the action (one of `CONTEXT_ACTION`), and why a state file kept a clear from being chosen. */
export type OrderAction = { action: string; stateRefusal: string | null; };

/** What a transcript search reads and picks: the reader, and what is picked from a transcript's text, or null when it has none. */
export type TranscriptSearch<T> = { reader: TranscriptReader; pick: (text: string) => T | null };

/** One transcript file to read, with the session it is wanted for and what is picked from it. */
export type TranscriptFile<T> = Readonly<{ file: string; label: string; reader: TranscriptReader; pick: (text: string) => T | null }>;

/** A transcript's whole text, as read. */
export type TextRead = { text: string; };

/** A transcript's head, as read. */
export type HeadRead = { head: string; };

/** A transcript file with its modification time, in ms. */
export type FileTime = { file: string; mtime: number; };

/** Whether a standing seat's state file can be rehydrated from: usable, or the refusal that says why not. */
export type StateFileVerdict = { usable: true; } | { usable: false; refusal: string | null; };

/** The size of a state file, when it is a regular file that can be opened, or the refusal that says why not. */
export type FileSizeReading = { bytes: number; } | { refusal: string | null; };

/** The size of an openable regular file, or the refusal that says why it is not one. */
export type OpenableFileSize = { bytes: number; } | { refusal: string; };

/** The options of a transcript read: the folder the transcripts are under, and the reader. */
export type TurnSearchOptions = { root?: string; reader?: TranscriptReader };
