/**
 * A competition's record on disk, and what it says was spent.
 */
import { messageOf } from "../../lib/attempt.ts";
import { readKept, writeKept } from "../../lib/state-files/kept-writes.ts";
import type { Cost, StageRecord } from "./competition.types.ts";

/**
 * The record at a path, or a new one when none is there. THROWS on a file that cannot be read as a record: starting over would forget what was spent.
 * @param path the record's file
 * @param now the time a new record starts at
 */
export function readRecord(path: string, now: number): StageRecord {
  const text = readKept(path);
  if (text === null) return { version: 1, starts: 0, startedAt: now, programs: [], result: null };
  const record = parsed(text, path);
  const isRecord = record?.version === 1 && Number.isSafeInteger(record.starts) && Number.isFinite(record.startedAt) && Array.isArray(record.programs);
  if (!isRecord) throw new Error(`${path} is not a competition record`);
  return record;
}

function parsed(text: string, path: string): StageRecord | null {
  try {
    return JSON.parse(text) as StageRecord | null;
  } catch (error) {
    throw new Error(`${path} is not JSON (${messageOf(error)})`, { cause: error });
  }
}

/** Writes the `record` to `path`, and answers once it is there. */
export async function saveRecord(path: string, record: StageRecord): Promise<void> {
  await writeKept(path, `${JSON.stringify(record, null, 2)}\n`);
}

/** What the competition of `record` used in all: its dollars, and the tokens and program time of those that ended. */
export function costOf(record: StageRecord): Cost {
  const ended = record.programs.map(({ end }) => end).filter((end) => end !== null);
  return { usd: spentUsd(record, ""), tokens: ended.reduce((sum, { tokens }) => sum + (tokens ?? 0), 0), ms: ended.reduce((sum, { ms }) => sum + ms, 0) };
}

/**
 * The dollars spent by the programs whose name starts with `prefix`. One whose cost is unknown, or that never ended, counts at its whole share,
 * as does a cost that is no number: counted as one, it would lift the cap.
 * @param record the competition's record
 * @param record.programs its programs
 * @param prefix "build", "review", or "" for all of them
 */
export function spentUsd({ programs }: StageRecord, prefix: string): number {
  return programs.filter(({ key }) => key.startsWith(prefix)).reduce((sum, { shareUsd, end }) => sum + (Number.isFinite(end?.usd) ? (end?.usd as number) : shareUsd), 0);
}
