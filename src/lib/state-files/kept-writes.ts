/**
 * The writer of the board's small state files (HEY-490): each is written beside itself and renamed over itself, as before.
 *
 * In a command and in a test a write is done when {@link writeKept} returns. The board turns on background writing ({@link startBackgroundWrites}), because a write that waits for a busy drive held its thread for seconds.
 * The writes then run one after another, in the order they were asked, across all files, so no later file lands before an earlier one. Until a write lands, {@link readKept} answers with what was written.
 * A caller that acts outward on what it wrote (posts, files, answers a request) awaits the write first: a process killed before a write lands keeps the file as it was.
 *
 * @module
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { messageOf } from "../attempt.ts";
import type { Failed, KeptText, Unlanded } from "./kept-writes.types.ts";

const unlanded = new Map<string, Unlanded>();
let background: { say: (line: string) => void } | null = null;
let last: Promise<void> = Promise.resolve();
let failed: Failed = { count: 0, error: null };

/**
 * Make each later write run off the thread that asks for it, and land what is still waiting when the process exits.
 * @param say where a write that failed is said
 */
export function startBackgroundWrites(say: (line: string) => void): void {
  if (background === null) process.on("exit", landKeptNow);
  background = { say };
}

/** Land every waiting write now and write at once again. For the board's end and for tests. */
export function stopBackgroundWrites(): void {
  landKeptNow();
  process.removeListener("exit", landKeptNow);
  background = null;
}

/**
 * Write `text` as the whole of the file at `path`. Without background writing it is there on return, and a failure is THROWN. With it, the promise resolves once the file holds the text and rejects when it cannot.
 * @param path the state file
 * @param text its whole new text
 */
export function writeKept(path: string, text: string): Promise<void> {
  if (background === null) {
    writeNow(path, text);
    return Promise.resolve();
  }
  const write: Unlanded = { text };
  unlanded.set(path, write);
  const landed = last.then(() => land(path, write));
  last = landed.catch((error: unknown) => sayFailed(path, write, error));
  return landed;
}

/** Resolves once every write asked so far has landed, and REJECTS when one failed since the call. */
export async function keptLanded(): Promise<void> {
  const before = failed.count;
  await last;
  if (failed.count > before) throw failed.error;
}

/**
 * The text of the state file at `path` as last written, `null` when there is none.
 * @param path the state file
 */
export function readKept(path: string): KeptText {
  const waiting = unlanded.get(path);
  if (waiting !== undefined) return waiting.text;
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function land(path: string, write: Unlanded): Promise<void> {
  // Nothing of this file waits any more: {@link landKeptNow} wrote it.
  if (!unlanded.has(path)) return;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.next`, write.text);
  await rename(`${path}.next`, path);
  if (unlanded.get(path) === write) unlanded.delete(path);
}

function sayFailed(path: string, write: Unlanded, error: unknown): void {
  failed = { count: failed.count + 1, error };
  if (unlanded.get(path) === write) unlanded.delete(path);
  background?.say(`${path} cannot be written, so it is as it was: ${messageOf(error).split("\n", 1)[0]}`);
}

/** A name of its own for the neighbour: a write under way may still hold `<path>.next`. */
function landKeptNow(): void {
  for (const [path, { text }] of unlanded) {
    try {
      writeNow(path, text, `${path}.exit.next`);
    } catch (error) {
      background?.say(`${path} cannot be written at exit: ${messageOf(error).split("\n", 1)[0]}`);
    }
  }
  unlanded.clear();
}

function writeNow(path: string, text: string, next = `${path}.next`): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, text);
  renameSync(next, path);
}
