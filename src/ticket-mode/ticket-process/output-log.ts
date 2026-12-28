// @ts-check
/** The output of a ticket process (HEY-261): one file that is moved aside when it is full, so a server that runs for a day cannot fill the disk */
import { appendFileSync, readFileSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";

import { attempt } from "../../lib/attempt.ts";
import type { OutputAppend } from "./output-log.types.ts";
import { LOG_FILE, OLD_LOG_FILE } from "./record.ts";

/** The most the file holds before it is moved to the old one, which it replaces. */
export const MAX_LOG_BYTES = 20 * 1024 * 1024;

/** Move the output in the folder `directory` to the old file; nothing when there is none. */
export const moveLogAside = (directory: string): void => void attempt(() => renameSync(join(directory, LOG_FILE), join(directory, OLD_LOG_FILE)));

/** What appends to the output in the folder `directory`, holding it to `maxBytes`. A write the disk refuses is dropped: the process matters more than its log. */
export function outputLog(directory: string, maxBytes: number = MAX_LOG_BYTES): OutputAppend {
  const path = join(directory, LOG_FILE);
  const held = attempt(() => statSync(path).size);
  let bytes = held.ok ? held.value : 0;
  return (chunk) => {
    const isFull = bytes > 0 && bytes + Buffer.byteLength(chunk) > maxBytes;
    if (isFull) moveLogAside(directory);
    const isKept = attempt(() => appendFileSync(path, chunk)).ok;
    bytes = (isFull ? 0 : bytes) + (isKept ? Buffer.byteLength(chunk) : 0);
  };
}

/** The last `count` lines of the output in the folder `directory`, the old file's before the new one's. */
export function lastLines(directory: string, count: number): string[] {
  const read = (name: string): string[] => {
    const text = attempt(() => readFileSync(join(directory, name), "utf8"));
    return text.ok ? text.value.replace(/\n$/, "").split("\n").filter((line, _at, all) => all.length > 1 || line !== "") : [];
  };
  const newest = read(LOG_FILE);
  return (newest.length >= count ? newest : [...read(OLD_LOG_FILE), ...newest]).slice(-count);
}
