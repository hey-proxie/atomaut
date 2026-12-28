// @ts-check
/**
 * What the board has judged of the merge queue's removals, one entry for each pull request, in `queue-unstarted.json` of its state directory (HEY-545). The three paths that answer a removal count here, so that a head is put back once also when its pull request moves from one path to another, and across a restart.
 * Changes are made one after another, and the file is written beside the old one and renamed over it.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { Change, Next, QueueReturn, QueueReturns } from "./queue-returns.types.ts";

/** How long an entry is kept after the board last looked at it: one of a pull request still watched is never dropped, or its head would be put back a second time. */
export const KEEP_MS = 14 * 24 * 60 * 60_000;

/** The last change begun for each state directory, which the next one waits for. */
const changing = new Map<string, Promise<unknown>>();

/** The file the record is kept in, in the board's state directory `stateDirectory`. */
export const queueReturnsPath = (stateDirectory: string): string => join(stateDirectory, "queue-unstarted.json");

/**
 * Make `change` to the entry of the pull request at `url` in `stateDirectory`, after every change begun before it, and drop the other entries not looked at for more than {@link KEEP_MS} at `now`. A change that answers undefined writes nothing. Answers what it wrote.
 */
export function changeQueueReturn(stateDirectory: string, url: string, { change, now }: Change): Promise<QueueReturn | undefined> {
  const made = after(changing.get(stateDirectory), () => written(stateDirectory, url, { change, now }));
  changing.set(stateDirectory, made);
  return made;
}

/** Run `next` once the change `before` has ended, however it ended: its failure is its own caller's. */
async function after<T>(before: Promise<unknown> | undefined, next: Next<T>): Promise<T> {
  await Promise.allSettled([before]);
  return next();
}

async function written(stateDirectory: string, url: string, { change, now }: Change): Promise<QueueReturn | undefined> {
  const returns = await loadQueueReturns(stateDirectory);
  const entry = change(returns[url]);
  if (entry === undefined) return undefined;
  const recent = Object.entries(returns).filter(([, { at, seen = at }]) => now - seen <= KEEP_MS);
  await replace(queueReturnsPath(stateDirectory), { ...Object.fromEntries(recent), [url]: { ...entry, seen: now } });
  return entry;
}

async function replace(path: string, returns: QueueReturns): Promise<void> {
  const next = `${path}.next`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(next, `${JSON.stringify(returns, null, 2)}\n`);
  await rename(next, path);
}

/** The record in `stateDirectory`, empty when there is no file. A file that cannot be read THROWS: read as empty, it would forget what was put back and do it again. */
export async function loadQueueReturns(stateDirectory: string): Promise<QueueReturns> {
  const path = queueReturnsPath(stateDirectory);
  const text = await textAt(path);
  if (text === null) return {};
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed)) throw new Error(`${path} is not a record of the board's answers to the merge queue's removals`);
  return parsed;
}

/** The text of the file at `path`, or null when there is none. */
async function textAt(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null && !Array.isArray(value);

const isRecord = (value: unknown): value is QueueReturns => isObject(value) && Object.values(value).every(isEntry);

const isEntry = (value: unknown): boolean => isObject(value) && typeof (value as QueueReturn).head === "string" && typeof (value as QueueReturn).at === "number";
