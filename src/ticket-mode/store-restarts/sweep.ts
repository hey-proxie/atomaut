// @ts-check
/**
 * The store-restarts source of the board's signals (HEY-511). On 2026-12-27 the metrics store was killed for memory 59 times and nothing on the board said so. At each tracker refresh, on a host that has the store, it reads the
 * restart count of each of the store's containers, and the kernel's lines when one rose, and lists each container that restarted or was killed for memory in the last 24 hours. A read of Docker that fails is logged once, and
 * what was listed stands until it ages out.
 * @module
 */
import { stat } from "node:fs/promises";
import { join } from "node:path";

import { readKept, writeKept } from "../../lib/state-files/kept-writes.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { messageOf } from "../pool/pool-state.ts";
import { isKernelReadNeeded, linesFrom, listedRises, recordAfter } from "./look.ts";
import { containersOf, kernelLinesSince, liveSeams } from "./read.ts";
import { signalsOf } from "./signals.ts";
import type { Board, StoreRecord, StoreRestartSeams } from "./store-restarts.types.ts";

const SOURCE = "store-restarts";

/** The boards whose read of Docker fails now, so that it is logged once until a read works. */
const dockerFailing = new WeakSet<Board>();

/** The file the record is kept in, in the board's `stateDirectory`. */
export const storeRecordPath = (stateDirectory: string): string => join(stateDirectory, `${SOURCE}.json`);

/**
 * Write the `store-restarts` signals of `context`'s board. A host with no store is asked nothing.
 * @param context the board
 * @param seams what the look runs through, where it is not the live one
 */
export async function syncStoreRestarts(context: Board, seams: Partial<StoreRestartSeams> = {}): Promise<void> {
  const all = { ...liveSeams, ...seams };
  if (!(await isThere(all.composeFile))) return write(context.settings.stateDir, []);
  await lookOrStand(context, all);
}

/** Look at the store of `context`'s board through `seams` and list what it gave, or, when Docker cannot be read, what still stands. */
async function lookOrStand(context: Board, seams: StoreRestartSeams): Promise<void> {
  const record = loadRecord(context.settings.stateDir);
  try {
    await listLook(context, record, seams);
    dockerFailing.delete(context);
  } catch (error) {
    sayUnread(context, seams, error);
    listStanding(context, record);
  }
}

/** List the rises of `record` that are still young enough, on `context`'s board. */
function listStanding(context: Board, record: StoreRecord | null): void {
  const standing = listedRises(record?.rises ?? [], context.now());
  write(context.settings.stateDir, signalsOf(standing));
}

/** List what one look through `seams` at the store of `context`'s board adds to its `record`. THROWS when Docker cannot be read. */
async function listLook(context: Board, record: StoreRecord | null, seams: StoreRestartSeams): Promise<void> {
  const rises = await recordLook(context, record, seams);
  write(context.settings.stateDir, signalsOf(rises));
}

/** Say through `say`, the seams', that the store of `context`'s board could not be read for `error`, once until a read works. */
function sayUnread(context: Board, { say }: StoreRestartSeams, error: unknown): void {
  if (!dockerFailing.has(context)) say(`store restarts: the store's containers could not be read: ${messageOf(error)}`);
  dockerFailing.add(context);
}

/**
 * One look through `seams` at the store of `context`'s board, kept in its state directory: the rises listed after it. THROWS when Docker cannot be read.
 * The look is timed before its reads, so that a kill during them is within the next look's lines.
 * @param context the board
 * @param record what it remembers, or null on its first look
 * @param seams what the look runs through
 */
async function recordLook(context: Board, record: StoreRecord | null, seams: StoreRestartSeams): Promise<StoreRecord["rises"]> {
  const at = context.now();
  const containers = await containersOf(seams);
  const kernel = record !== null && isKernelReadNeeded(record, containers) ? await kernelLinesSince(seams, linesFrom(record, at)) : { lines: [] };
  const next = recordAfter({ record, containers, kernel, at });
  const text = JSON.stringify(next, null, 2);
  void writeKept(storeRecordPath(context.settings.stateDir), `${text}\n`);
  return next.rises;
}

/** Whether there is a file at `path`; any failure but its absence is THROWN. */
async function isThere(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** The record in `stateDirectory`, or null when the board has none yet. */
function loadRecord(stateDirectory: string): StoreRecord | null {
  const text = readKept(storeRecordPath(stateDirectory));
  return text === null ? null : (JSON.parse(text) as StoreRecord);
}

/** Write `signals` as this source's list in `stateDirectory`. Nothing is written while nothing is, and was not, listed. */
function write(stateDirectory: string, signals: readonly BoardSignal[]): void {
  if (signals.length > 0 || loadSignals(stateDirectory).some(({ kind }) => kind === "store-restarted")) setSignals(stateDirectory, SOURCE, signals);
}
