// @ts-check
/**
 * The lines of the receiver's queue that ticket mode has not read, by a cursor of its own, with no synchronous call (HEY-287).
 *
 * THE CURSOR holds the inode and the byte offset. The receiver renames a full queue to `<queue>.1`, so a cursor whose inode is that file's finishes it before the new one is started. A first
 * look, with no cursor, starts at the end: the board's first polls read everything anyway.
 */
import { mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { dirname } from "node:path";

/** The most bytes one look reads, so a backlog is taken over several looks and never in one stall of the board thread. */
export const MAX_READ_BYTES = 1024 * 1024;

const NEWLINE = 0x0a;

/** Where ticket mode has read to. Inode 0 is no file yet: whichever appears first is read from its start. */
type Cursor = Readonly<{ inode: number; offset: number }>;

/** The queue and the cursor kept in it. */
type Paths = Readonly<{ queuePath: string; cursorPath: string }>;

/** The complete lines one look found, and `commit`, which moves the cursor past them. */
export type Tail = Readonly<{ lines: readonly string[]; commit: () => Promise<void> }>;

/** The lines a look found and where the cursor goes for them. */
type Found = Readonly<{ lines: readonly string[]; to: Cursor }>;

type Opened = Readonly<{ handle: FileHandle; inode: number; size: number }>;

/**
 * The next lines of the queue after the cursor, both named by `paths`. A last line with no newline is left for the next look. Nothing moves until `commit`.
 * @param paths the queue and the cursor
 */
export async function readTail(paths: Paths): Promise<Tail> {
  const cursor = await readCursor(paths.cursorPath);
  const current = await openQueue(paths.queuePath);
  try {
    return tailOf(paths.cursorPath, cursor, await findFrom({ queuePath: paths.queuePath, current, cursor }));
  } finally {
    await current?.handle.close();
  }
}

/**
 * The tail of what a look `found`: its lines, and a commit that writes the cursor when it moved.
 * @param path the cursor file
 * @param cursor the kept cursor, or null for none
 * @param found what the look found, or null for nothing
 */
function tailOf(path: string, cursor: Cursor | null, found: Found | null): Tail {
  const moved = found !== null && (found.to.inode !== cursor?.inode || found.to.offset !== cursor.offset);
  return { lines: found?.lines ?? [], commit: async () => { if (moved) await writeCursor(path, found.to); } };
}

/**
 * What a look finds, or null for nothing to say: with no cursor, the end of the queue; with no queue, nothing.
 * @param at where the look is made
 * @param at.queuePath the queue's path
 * @param at.current the queue, opened, or null for none
 * @param at.cursor the kept cursor, or null for none
 */
async function findFrom({ queuePath, current, cursor }: Readonly<{ queuePath: string; current: Opened | null; cursor: Cursor | null }>): Promise<Found | null> {
  if (cursor === null) return { lines: [], to: current === null ? { inode: 0, offset: 0 } : { inode: current.inode, offset: current.size } };
  if (current === null) return null;
  if (current.inode === cursor.inode) return linesFrom(current, cursor.offset > current.size ? 0 : cursor.offset);
  return (await restOfRenamed(`${queuePath}.1`, cursor)) ?? linesFrom(current, 0);
}

/**
 * The lines left after `cursor` in the renamed file at `path`, or null when it is not the cursor's file or holds no more whole lines.
 * @param path the renamed queue
 * @param cursor the kept cursor
 */
async function restOfRenamed(path: string, cursor: Cursor): Promise<Found | null> {
  const renamed = await openQueue(path);
  try {
    const found = renamed?.inode === cursor.inode ? await linesFrom(renamed, cursor.offset) : null;
    return found !== null && found.to.offset > cursor.offset ? found : null;
  } finally {
    await renamed?.handle.close();
  }
}

/**
 * The complete lines of `file` from `start`, at most {@link MAX_READ_BYTES} of them. A full read with no newline is a line longer than any delivery's, and is passed over, or the reader would never get past it.
 * @param file the opened queue
 * @param start the offset to read from
 */
async function linesFrom(file: Opened, start: number): Promise<Found> {
  const buffer = Buffer.alloc(Math.max(0, Math.min(file.size - start, MAX_READ_BYTES)));
  const { bytesRead } = await file.handle.read(buffer, 0, buffer.length, start);
  const end = buffer.subarray(0, bytesRead).lastIndexOf(NEWLINE);
  if (end === -1) return { lines: [], to: { inode: file.inode, offset: bytesRead === MAX_READ_BYTES ? start + bytesRead : start } };
  const lines = buffer.toString("utf8", 0, end).split("\n").filter((line) => line.trim() !== "");
  return { lines, to: { inode: file.inode, offset: start + end + 1 } };
}

/**
 * The file at `path`, opened, or null when there is none. The inode and size are of the file opened, so a rename meanwhile cannot part them.
 * @param path the queue
 */
async function openQueue(path: string): Promise<Opened | null> {
  const handle = await open(path, "r").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (handle === null) return null;
  const { ino, size } = await handle.stat();
  return { handle, inode: ino, size };
}

/**
 * The cursor kept at `path`, or null for none, or for a file that does not hold one.
 * @param path the cursor file
 */
async function readCursor(path: string): Promise<Cursor | null> {
  const text = await readFile(path, "utf8").catch(() => "");
  const match = /^(\d+) (\d+)$/.exec(text.trim());
  return match === null ? null : { inode: Number(match[1]), offset: Number(match[2]) };
}

/**
 * Keeps the `cursor` at `path`, written whole.
 * @param path the cursor file
 * @param cursor where ticket mode has read to
 */
async function writeCursor(path: string, cursor: Cursor): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, `${cursor.inode} ${cursor.offset}\n`);
  await rename(`${path}.tmp`, path);
}
