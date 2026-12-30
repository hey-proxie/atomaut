/**
 * The writer of the board's small state files (HEY-490): each is written beside itself and renamed over itself, as before.
 *
 * In a command and in a test a write is done when {@link writeKept} returns. The board turns on background writing ({@link startBackgroundWrites}), because a write that waits for a busy drive held its thread for seconds.
 * The writes then run one after another, in the order they were asked, across all files, so no later file lands before an earlier one. Until a write lands, {@link readKept} answers with what was written.
 * A caller that acts outward on what it wrote (posts, files, answers a request) awaits the write first: a process killed before a write lands keeps the file as it was.
 *
 * @module
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { messageOf } from "../attempt.ts";
import type { Forget, KeptText, SayFailed, Unlanded, Writer } from "./kept-writes.types.ts";

const unlanded = new Map<string, Unlanded>();
const writer: Writer = { say: null, last: Promise.resolve(), failed: { count: 0, error: null } };

/**
 * Make each later write run off the thread that asks for it. When the process exits, what is still waiting lands, and a write asked by a later exit handler is made at once.
 * @param say where a write that failed is said
 */
export function startBackgroundWrites(say: SayFailed): void {
  if (writer.say === null) process.on("exit", stopBackgroundWrites);
  writer.say = say;
}

/** Land every waiting write now and write at once again. For the board's end and for tests. */
export function stopBackgroundWrites(): void {
  landKeptNow();
  process.removeListener("exit", stopBackgroundWrites);
  writer.say = null;
}

/**
 * Write `text` as the whole of the file at `path`. Without background writing it is there on return, and a failure is THROWN. With it, the promise resolves once the file holds the text and rejects when it cannot.
 * @param path the state file
 * @param text its whole new text
 */
export function writeKept(path: string, text: string): Promise<void> {
  if (writer.say === null) return writtenNow(path, text);
  const write: Unlanded = { text };
  unlanded.delete(path);
  unlanded.set(path, write);
  const landed = landAfter(writer.last, path, write);
  writer.last = settled(landed, path, write);
  write.landed = landed;
  return landed;
}

/**
 * Call `forget` when the write of the file at `path` that waits now fails: for a caller that holds in memory what it wrote, so that it writes it again.
 * @param path the state file
 * @param forget drops what the caller holds as written
 */
export function forgetIfLost(path: string, forget: Forget): void {
  void unlanded.get(path)?.landed?.catch(forget);
}

/**
 * The landing of the write of the file at `path` that waits now; resolved when none waits.
 * @param path the state file
 */
export const keptLanding = (path: string): Promise<void> => unlanded.get(path)?.landed ?? Promise.resolve();

/** Resolves once nothing is pending: no write waits and none is under way, whether it landed or failed. For a test, before it removes the folder it wrote in. */
export async function keptIdle(): Promise<void> {
  let waited: Promise<void> | null = null;
  while (waited !== writer.last) {
    waited = writer.last;
    await waited;
  }
}

function writtenNow(path: string, text: string): Promise<void> {
  writeNow(path, text);
  return Promise.resolve();
}

/** How many writes failed so far: what {@link keptLanded} is given to judge from an earlier moment. */
export const keptFailures = (): number => writer.failed.count;

/**
 * Resolves once every write asked so far has landed, and REJECTS when one failed since `before`.
 * @param before the failures there were when the writes being awaited began, by default at this call
 */
export async function keptLanded(before = keptFailures()): Promise<void> {
  await writer.last;
  if (writer.failed.count > before) throw writer.failed.error;
}

/**
 * The text of the state file at `path` as last written, `null` when there is none.
 * @param path the state file
 */
export function readKept(path: string): KeptText | null {
  return unlanded.get(path)?.text ?? readOnDrive(path);
}

function readOnDrive(path: string): KeptText | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Write `write` to `path` once `earlier`, the write asked before it, has ended. A path that waits no more was written by {@link landKeptNow}.
 */
async function landAfter(earlier: Promise<void>, path: string, write: Unlanded): Promise<void> {
  await earlier;
  if (!unlanded.has(path)) return;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.next`, write.text);
  await rename(`${path}.next`, path);
  forget(path, write);
}

/** `landed`, the landing of `write` at `path`, never rejected, so that one write that fails stops no later one. */
async function settled(landed: Promise<void>, path: string, write: Unlanded): Promise<void> {
  try {
    await landed;
  } catch (error) {
    sayFailed(path, write, error);
  }
}

function sayFailed(path: string, write: Unlanded, error: unknown): void {
  writer.failed = { count: writer.failed.count + 1, error };
  forget(path, write);
  writer.say?.(`${path} cannot be written, so it is as it was: ${messageOf(error).split("\n", 1)[0]}`);
}

function forget(path: string, write: Unlanded): void {
  if (unlanded.get(path) === write) unlanded.delete(path);
}

/** A neighbour of its own name: a write under way may still hold `<path>.next`, which is removed so that its rename, run late, fails and puts no older text back. */
function landKeptNow(): void {
  for (const [path, { text }] of unlanded) landAtExit(path, text);
  unlanded.clear();
}

function landAtExit(path: string, text: string): void {
  try {
    replaceAtExit(path, text);
  } catch (error) {
    writer.say?.(`${path} cannot be written at exit: ${messageOf(error).split("\n", 1)[0]}`);
  }
}

function replaceAtExit(path: string, text: string): void {
  rmSync(`${path}.next`, { force: true });
  writeNow(path, text, `${path}.exit.next`);
}

function writeNow(path: string, text: string, next = `${path}.next`): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, text);
  renameSync(next, path);
}
