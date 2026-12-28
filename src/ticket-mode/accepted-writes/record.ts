// @ts-check
/** `accepted-writes.json`, the writes the board answered "not yet" and keeps (HEY-272). */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { LogLine } from "./index.types.ts";
import type { SavedWrite, UnreadableFailure, WritesFile } from "./record.types.ts";

const OWNER_ONLY = 0o600;

/** The writes at `path`. A file that cannot be read is moved aside, not overwritten, and said once to `log`. */
export function loadWrites(path: string, log: LogLine): readonly SavedWrite[] {
  try {
    return readWrites(path);
  } catch (error) {
    return setAside(path, { err: error, log });
  }
}

/** The writes the file at `path` holds; throws when it holds none that can be read. */
function readWrites(path: string): readonly SavedWrite[] {
  if (!existsSync(path)) return [];
  const { writes } = JSON.parse(readFileSync(path, "utf8")) as WritesFile;
  if (!Array.isArray(writes)) throw new TypeError("it holds no writes");
  return writes;
}

/** Move the file at `path` out of the way, telling why as `failure` has it, and answer that no write is held. */
function setAside(path: string, failure: UnreadableFailure): readonly SavedWrite[] {
  renameSync(path, `${path}.unreadable`);
  failure.log(`${path} could not be read (${String((failure.err as Error)?.message ?? failure.err)}), so it was moved to ${path}.unreadable and the writes in it are not tried`);
  return [];
}

/** Replace the file at `path` with `writes`, whole. */
export function saveWrites(path: string, writes: readonly SavedWrite[]): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.next`;
  writeFileSync(next, `${JSON.stringify({ writes })}\n`, { mode: OWNER_ONLY });
  renameSync(next, path);
}
