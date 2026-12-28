/**
 * Reads what a checkout's files say, off the board's thread, and remembers it by each file's size and modified time (HEY-535): a second look opens nothing.
 */
import { open } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { sep } from "node:path";
import { opensAsObject, jsonVerdictOfText } from "./verdict-json.ts";
import type { FileSaid, FileStamp, OpenFile, Remembered, VerdictReader } from "./verdict-reader.types.ts";

/** A larger file is no verdict: a review is a few pages of words. */
const MAX_JSON_BYTES = 1_000_000;

/** What is read of a file that is no JSON verdict. */
const HEAD_BYTES = 512;

/**
 * A reader of verdict files, with a memory of its own.
 * @param openFile opens a file to be read
 */
export function verdictReader(openFile: OpenFile = (path) => open(path, "r")): VerdictReader {
  const memory = new Map<string, Remembered>();
  const turns = new Map<string, Promise<unknown>>();
  return {
    saidBy: (path, stamp) => saidBy({ memory, openFile }, path, stamp),
    remember: (path, entry) => { memory.set(path, entry); },
    forget: (tree, kept) => {
      for (const path of memory.keys()) if (path.startsWith(`${tree}${sep}`) && kept?.has(path) !== true) memory.delete(path);
    },
    inTurn: (tree, look) => {
      const turn = (turns.get(tree) ?? Promise.resolve()).then(look, look);
      turns.set(tree, turn);
      return turn;
    },
  };
}

async function saidBy({ memory, openFile }: { memory: Map<string, Remembered>; openFile: OpenFile }, path: string, { size, mtimeMs }: FileStamp): Promise<FileSaid | null> {
  const known = memory.get(path);
  if (known?.size === size && known.mtimeMs === mtimeMs) return known.said;
  const said = await read(openFile, path, size);
  if (said !== null) memory.set(path, { size, mtimeMs, said });
  return said;
}

/** What the file at `path`, of `size` bytes, says, read on one handle, or null when it cannot be read. */
async function read(openFile: OpenFile, path: string, size: number): Promise<FileSaid | null> {
  let handle: FileHandle | null = null;
  try {
    handle = await openFile(path);
    return await saidOn(handle, size);
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

async function saidOn(handle: FileHandle, size: number): Promise<FileSaid> {
  const buffer = Buffer.alloc(HEAD_BYTES);
  const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
  const start = buffer.subarray(0, bytesRead).toString("utf8");
  const json = size <= MAX_JSON_BYTES && opensAsObject(start) ? jsonVerdictOfText(await handle.readFile("utf8")) : null;
  return json === null ? { line: start.split("\n", 1)[0] } : { json };
}
