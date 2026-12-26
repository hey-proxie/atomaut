import type { QueueLine } from "../event-receiver-program.ts";

/** Where a queue event points: a pull request or an issue by its number, or a commit or merge group by its sha. */
export type Scope =
  | { repo: string; kind: "pr" | "issue"; number: number; }
  | { repo: string; kind: "sha" | "merge-group"; sha: string; };

/** What `readNewEvents` returns: the events after the cursor, and where the next read must start. */
export type ReadResult = {
  events: QueueLine[];
  /** Complete lines after the cursor that did not parse as an event. Named on stderr; never thrown over, never silently dropped. */
  unreadable: number;
  /** The byte offset just past the last complete line read: what to hand `ackThrough` once the events are handled. */
  through: number;
  /** The inode of the file `through` is an offset of, to hand `ackThrough` with it. */
  inode?: number;
};

/** The events read from one file, the count of its unreadable lines, and the offset just past its last complete line. */
export type ReadLines = { events: QueueLine[]; unreadable: number; through: number; };

/** The cursor: a byte offset into the queue, with the inode of the file the offset is in. It is a byte offset and not a line count, so that a half-written last line is not consumed. */
export type Cursor = { offset: number; inode: number | undefined; };

/** The two files `readNewEvents` reads: the queue the receiver appends to, and the file holding the cursor. */
export type QueueCursorPaths = { queuePath: string; cursorPath: string; };

/** The arguments of `ackThrough`: the cursor file, the offset to move it to, and the inode of the file that offset is in. */
export type AckThroughOptions = { cursorPath: string; through: number; inode?: number | undefined; };

/** One queue line to note: its trimmed text, its number in the file, the file's path, and the events collected so far. */
export type QueueLineNote = { text: string; lineNumber: number; queuePath: string; events: QueueLine[] };
