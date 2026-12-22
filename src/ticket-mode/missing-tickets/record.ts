// @ts-check
/** The record of the tickets the tracker says it does not have (HEY-272): `missing-tickets.json`, beside the queue file, replaced whole by rename. Each change reads, changes and writes it with nothing awaited between, so two posts in flight never lose each other's count. */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** The refusals after which a ticket counts as gone: a few, which allows for a tracker briefly behind its own writes. */
export const GONE_AFTER = 3;

/** What is kept of a ticket the tracker refused: how often and, once it counts as gone, when and in the tracker's words. */
export type MissingTicket = Readonly<{ refusals: number; goneAt?: string; said?: string }>;

/** What the file holds, by ticket key. */
export type MissingFile = Readonly<{ tickets: Readonly<Record<string, MissingTicket>> }>;

/** Where the record is kept: in `queueDir`, the queue file's directory. */
export const missingTicketsPath = (queueDir: string): string => join(queueDir, "missing-tickets.json");

/** The record on disk at `path`, or an empty one when there is no file. A file that cannot be read THROWS: read as empty, it would be written over. */
export function loadMissing(path: string): MissingFile {
  if (!existsSync(path)) return { tickets: {} };
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isMissingFile(parsed)) throw new Error(`${path} is not a record of missing tickets`);
  return parsed;
}

/** Replace the file at `path` whole with `file`: write beside it, then rename over it. */
export function saveMissing(path: string, file: MissingFile): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.next`;
  writeFileSync(next, `${JSON.stringify(file, null, 2)}\n`);
  renameSync(next, path);
}

/** Whether `value` is what {@link saveMissing} writes. */
function isMissingFile(value: unknown): value is MissingFile {
  const tickets = (value as { tickets?: unknown } | null)?.tickets;
  if (typeof tickets !== "object" || tickets === null || Array.isArray(tickets)) return false;
  return Object.values(tickets).every((ticket) => typeof (ticket as { refusals?: unknown } | null)?.refusals === "number");
}
