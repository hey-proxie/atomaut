// a11ign/a11ign#5043, agent-org#979: THE GATE'S SIDE OF THE EVENT QUEUE. `event-receiver.ts` appends one JSON line per accepted delivery; this reads them back, once, in order.
//
// THE CURSOR is a byte offset into the queue, kept in its own file, and it moves ONLY when `ackThrough` is called. A tick that crashes before acking re-reads the same events on the next
// read (at-least-once); the consumer is idempotent because reading a pull request again is harmless. A byte offset, not a line count, so that a half-written last line is simply not consumed.
//
// Reads only the queue and cursor files: no `gh`, no network (a test pins the import list).
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import type { QueueLine } from "./event-receiver.ts";

export type Scope =
  | { repo: string; kind: "pr" | "issue"; number: number; }
  | { repo: string; kind: "sha" | "merge-group"; sha: string; };

export type ReadResult = {
  events: QueueLine[];
  /** Complete lines after the cursor that did not parse as an event. Named on stderr; never thrown over, never silently dropped. */
  unreadable: number;
  /** The byte offset just past the last complete line read: what to hand `ackThrough` once the events are handled. */
  through: number;
  /** The inode of the file `through` is an offset of, to hand `ackThrough` with it. */
  inode?: number;
};

const CHECK_EVENTS = ["check_suite", "check_run", "workflow_run"];
const NEWLINE = 0x0a;

/**
 * The queue lines after the cursor. A last line with no newline is the receiver mid-append: not read, not counted, left for the next call. When the receiver has renamed the queue the cursor was
 * taken in to `<queue>.1` (`event-receiver.ts`), its unread lines come first, then the new file's from the start.
 */
export function readNewEvents({ queuePath, cursorPath }: { queuePath: string; cursorPath: string; }): ReadResult {
  const cursor = readCursor(cursorPath);
  const inode = inodeOf(queuePath);
  if (inode === undefined) return { events: [], unreadable: 0, through: cursor.offset };
  const rotated = wasRenamed(queuePath, cursor, inode);
  const before = rotated ? unreadOfRenamed(`${queuePath}.1`, cursor) : NOTHING;
  const after = readLines(queuePath, rotated ? 0 : cursor.offset);
  return { events: [...before.events, ...after.events], unreadable: before.unreadable + after.unreadable, through: after.through, inode };
}

type Lines = { events: QueueLine[]; unreadable: number; through: number; };

const NOTHING: Lines = { events: [], unreadable: 0, through: 0 };

const inodeOf = (path: string): number | undefined => statSync(path, { throwIfNoEntry: false })?.ino;

/**
 * Whether the file `cursor` is in has been renamed away from `queuePath`, now the file `inode`. A cursor written before the queue was ever renamed holds no inode: one past the end of the queue, and within `<queue>.1`, was in that file.
 */
function wasRenamed(queuePath: string, cursor: Cursor, inode: number): boolean {
  if (cursor.inode !== undefined) return cursor.inode !== inode;
  return cursor.offset > sizeOf(queuePath) && cursor.offset <= sizeOf(`${queuePath}.1`);
}

const sizeOf = (path: string): number => statSync(path, { throwIfNoEntry: false })?.size ?? 0;

/** What is left after `cursor` in the renamed queue at `path`, or nothing when it is not the cursor's file. */
function unreadOfRenamed(path: string, cursor: Cursor): Lines {
  return cursor.inode === undefined || inodeOf(path) === cursor.inode ? readLines(path, cursor.offset) : NOTHING;
}

/** The complete lines of `path` from the offset `start`, and the offset just past the last of them. */
function readLines(path: string, start: number): Lines {
  const bytes = readFileSync(path);
  const from = offsetWithin(path, bytes, start);
  const through = Math.max(from, bytes.lastIndexOf(NEWLINE) + 1);
  return { ...eventsIn(path, bytes.subarray(from, through).toString("utf8"), lineNumberAt(bytes, from)), through };
}

/** The events of the whole lines `text` holds, the first of which is line `firstLine` of `path`. */
function eventsIn(path: string, text: string, firstLine: number): Omit<Lines, "through"> {
  const events: QueueLine[] = [];
  let unreadable = 0;
  text.split("\n").forEach((line, index) => {
    if (line.trim() !== "") unreadable += noteEventLine({ text: line.trim(), lineNumber: firstLine + index, queuePath: path, events });
  });
  return { events, unreadable };
}

/** `start`, or 0 for one past the end of `bytes`: the queue at `path` was replaced or truncated, offsets of the old file mean nothing here, and a re-read is harmless. */
function offsetWithin(path: string, bytes: Buffer, start: number): number {
  if (start <= bytes.length) return start;
  process.stderr.write(`event-queue: cursor ${start} is past the end of ${path} (${bytes.length} bytes); reading from the start\n`);
  return 0;
}

/** The number, from 1, of the line of `bytes` that begins at `offset`. */
function lineNumberAt(bytes: Buffer, offset: number): number {
  let number = 1;
  for (let index = 0; index < offset; index += 1) if (bytes[index] === NEWLINE) number += 1;
  return number;
}

function noteEventLine({ text, lineNumber, queuePath, events }: { text: string; lineNumber: number; queuePath: string; events: QueueLine[] }): number {
  const event = parseEvent(text);
  if (event === null) {
    process.stderr.write(`event-queue: ${queuePath} line ${lineNumber} is not an event; counted unreadable\n`);
    return 1;
  }
  events.push(event);
  return 0;
}

/** The event the queue line `text` holds, or null for a line that is not one. */
export function parseEvent(text: string): QueueLine | null {
  let value: any;
  try { value = JSON.parse(text); } catch { return null; }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  if (typeof value.deliveryId !== "string" || typeof value.event !== "string") return null;
  return value as QueueLine;
}

type Cursor = { offset: number; inode: number | undefined; };

/**
 * The cursor, or offset 0 when there is none. It holds the offset and, since the receiver renames a full queue, the inode of the file the offset is in. One that is neither is a damaged file, and
 * reading again from the start is harmless, so it is offset 0 and said.
 */
function readCursor(cursorPath: string): Cursor {
  if (!existsSync(cursorPath)) return { offset: 0, inode: undefined };
  const text = readFileSync(cursorPath, "utf8").trim();
  const match = /^(\d+)(?: (\d+))?$/.exec(text);
  if (match !== null) return { offset: Number(match[1]), inode: match[2] === undefined ? undefined : Number(match[2]) };
  process.stderr.write(`event-queue: cursor ${cursorPath} holds ${JSON.stringify(text)}, not a byte offset; reading from the start\n`);
  return { offset: 0, inode: undefined };
}

/** Moves the cursor to `through` of the file `inode`, atomically (temp file, then rename). The only thing that moves it. */
export function ackThrough({ cursorPath, through, inode }: { cursorPath: string; through: number; inode?: number | undefined; }): void {
  if (!Number.isInteger(through) || through < 0) throw new Error(`event-queue: cannot ack through ${through}: not a byte offset`);
  const temporary = `${cursorPath}.tmp`;
  writeFileSync(temporary, inode === undefined ? `${through}\n` : `${through} ${inode}\n`);
  renameSync(temporary, cursorPath);
}

/** The distinct things the events name, in first-seen order: two events for one pull request are one scope. */
export function scopesOf(events: QueueLine[]): Scope[] {
  const seen = new Set<string>();
  const scopes: Scope[] = [];
  for (const event of events) {
    const scope = scopeOf(event);
    if (scope === null) continue;
    const key = `${scope.repo}\n${scope.kind}\n${"number" in scope ? scope.number : scope.sha}`;
    if (seen.has(key)) continue;
    seen.add(key);
    scopes.push(scope);
  }
  return scopes;
}

/** What one event names, or null where it names nothing the gate can read (no repository, or no number and no commit). */
function scopeOf(event: QueueLine): Scope | null {
  const { repo, number, sha } = event;
  if (typeof repo !== "string" || repo === "") return null;
  if (event.event === "merge_group") return typeof sha === "string" && sha !== "" ? { repo, kind: "merge-group", sha } : null;
  if (event.event === "issues" || event.event === "issue_comment") return Number.isInteger(number) ? { repo, kind: "issue", number: number as number } : null;
  if (event.event === "pull_request" || event.event === "pull_request_review" || CHECK_EVENTS.includes(event.event)) {
    // A check or workflow event with a pull request number is that pull request; with none it is the commit.
    if (Number.isInteger(number)) return { repo, kind: "pr", number: number as number };
    return typeof sha === "string" && sha !== "" ? { repo, kind: "sha", sha } : null;
  }
  return null;
}

/** The repositories with at least one event, each once, in first-seen order. */
export function changedRepos(events: QueueLine[]): string[] {
  return [...new Set(events.flatMap((event) => (typeof event.repo === "string" && event.repo !== "" ? [event.repo] : [])))];
}
