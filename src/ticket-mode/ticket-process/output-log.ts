// @ts-check
/** The output of a ticket process (HEY-261): one file that is moved aside when it is full, so a server that runs for a day cannot fill the disk */
import { appendFileSync, readFileSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { attempt } from "../../lib/attempt.ts";
import { LOG_FILE, OLD_LOG_FILE } from "./record.ts";

/** The most the file holds before it is moved to the old one, which it replaces. */
export const MAX_LOG_BYTES = 20 * 1024 * 1024;

/** Move the output in the folder `dir` to the old file; nothing when there is none. */
export const moveLogAside = (dir: string): void => void attempt(() => renameSync(join(dir, LOG_FILE), join(dir, OLD_LOG_FILE)));

/** What appends to the output in the folder `dir`, holding it to `maxBytes`. A write the disk refuses is dropped: the process matters more than its log. */
export function outputLog(dir: string, maxBytes: number = MAX_LOG_BYTES): (chunk: string | Uint8Array) => void {
  const path = join(dir, LOG_FILE);
  const held = attempt(() => statSync(path).size);
  let bytes = held.ok ? held.value : 0;
  return (chunk) => {
    const isFull = bytes > 0 && bytes + Buffer.byteLength(chunk) > maxBytes;
    if (isFull) moveLogAside(dir);
    const isKept = attempt(() => appendFileSync(path, chunk)).ok;
    bytes = (isFull ? 0 : bytes) + (isKept ? Buffer.byteLength(chunk) : 0);
  };
}

/** The last `count` lines of the output in the folder `dir`, the old file's before the new one's. */
export function lastLines(dir: string, count: number): string[] {
  const read = (name: string): string[] => {
    const text = attempt(() => readFileSync(join(dir, name), "utf8"));
    return text.ok ? text.value.replace(/\n$/, "").split("\n").filter((line, _at, all) => all.length > 1 || line !== "") : [];
  };
  const newest = read(LOG_FILE);
  return (newest.length >= count ? newest : [...read(OLD_LOG_FILE), ...newest]).slice(-count);
}
