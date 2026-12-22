// @ts-check
/** `accepted-writes.json`, the writes the board answered "not yet" and keeps (HEY-272). */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** A kept write on disk: what to run again, or how it ended. */
export type SavedWrite = Readonly<{
  signature: string;
  path: string;
  /** Empty once the write has ended. */
  body: Readonly<Record<string, unknown>>;
  startedAt: number;
  acceptedAt: number;
  finishedAt?: number;
  answer?: [number, unknown];
}>;

const OWNER_ONLY = 0o600;

/** The writes at `path`. A file that cannot be read is moved aside, not overwritten, and said once to `log`. */
export function loadWrites(path: string, log: (line: string) => void): readonly SavedWrite[] {
  try {
    return readWrites(path);
  } catch (err) {
    return setAside(path, { err, log });
  }
}

/** The writes the file at `path` holds; throws when it holds none that can be read. */
function readWrites(path: string): readonly SavedWrite[] {
  if (!existsSync(path)) return [];
  const { writes } = JSON.parse(readFileSync(path, "utf8")) as { writes: readonly SavedWrite[] };
  if (!Array.isArray(writes)) throw new Error("it holds no writes");
  return writes;
}

/** Move the file at `path` out of the way, telling why as `failure` has it, and answer that no write is held. */
function setAside(path: string, failure: Readonly<{ err: unknown; log: (line: string) => void }>): readonly SavedWrite[] {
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
