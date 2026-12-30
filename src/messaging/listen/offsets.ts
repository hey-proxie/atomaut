import { closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";

import { attempt } from "../../lib/attempt.ts";
import type { LineSink } from "../chats.types.ts";
import type { OffsetRecord, OffsetStore, OffsetStoreOptions } from "./offsets.types.ts";

const OFFSET_FILE_MODE = 0o600;
const OFFSET_DIRECTORY_MODE = 0o700;

/**
 * Where the offset is kept, so a restart asks from it. A corrupt or unreadable file is "no offset": the ledger's dedupe makes asking from
 * the beginning of what Telegram still holds safe, and a listener that refuses to start over a bad cache is worse than one that replays.
 * The file is one per host and belongs to the listener, whichever provider is listening.
 * @param path the file the offset is kept in
 * @param options the optional parts
 * @param options.log receives a line when the file is present but unusable
 */
export function createOffsetStore(path: string, { log = () => {} }: OffsetStoreOptions = {}): OffsetStore {
  return {
    path,
    read: () => readOffset(path, log),
    write: (offset) => writeOffset(path, offset),
  };
}

/** The offset the file at `path` holds, or undefined, said to `log` unless there is simply no file. */
function readOffset(path: string, log: LineSink): number | undefined {
  const file = attempt((): unknown => JSON.parse(readFileSync(path, "utf8")).offset);
  if (!file.ok) {
    if ((file.error as NodeJS.ErrnoException).code !== "ENOENT") log(`offset file ${path} is unreadable (${(file.error as Error).message}); asking from the start`);
    return undefined;
  }
  if (Number.isSafeInteger(file.value) && (file.value as number) >= 0) return file.value as number;
  log(`offset file ${path} does not hold an offset; asking from the start`);
  return undefined;
}

/** Replaces the file at `path` with one holding `offset`. */
function writeOffset(path: string, offset: number): void {
  mkdirSync(dirname(path), { recursive: true, mode: OFFSET_DIRECTORY_MODE });
  const temporary = `${path}.${process.pid}.tmp`;
  writeTemporary(temporary, { offset });
  renameSync(temporary, path);
}

/** Writes `record` to a new file at `temporary`, created 0600 to be renamed into place: a crash leaves the old file or the whole new one, never half of one. One that cannot be written is removed. */
function writeTemporary(temporary: string, record: OffsetRecord): void {
  const descriptor = openSync(temporary, "w", OFFSET_FILE_MODE);
  const written = attempt(() => writeSync(descriptor, `${JSON.stringify(record)}\n`));
  closeSync(descriptor);
  if (written.ok) return;
  unlinkSync(temporary);
  throw written.error;
}
