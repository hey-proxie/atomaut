import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { attempt } from "../../lib/attempt.ts";
import { isShaped } from "../../lib/shaped.ts";
import type { EmptyStateInput, IngestState, LoadedState, LoadStateInput, PlanReadInput, ReadPlan } from "./ingest-state.types.ts";

/**
 * Raise this when a fix to what a turn carries must reach turns already stored: another version's state is a cold start, which reads every transcript from byte 0, and
 * `appendToStore` supersedes each stored turn whose copy differs.
 */
export const STATE_VERSION = 7;

/** The first bytes hashed to tell a rewritten file from a grown one. Small, so that checking a grown file costs next to nothing. */
export const HEAD_BYTES = 256;

/**
 * The state file of a store: beside it, named for it, so a scratch `--store` has a scratch state. It holds what the ingest has read, so `trace` re-reads only the bytes a transcript gained.
 * @param storePath the store's path
 */
export const stateFileFor = (storePath: string) => `${storePath}.ingest-state.json`;

export const fingerprint = (bytes: Buffer | Uint8Array) => createHash("sha1").update(bytes).digest("hex");

const parseStateFile = (statePath: string) => attempt<unknown>(() => JSON.parse(readFileSync(statePath, "utf8")));

/**
 * The state to resume from, or an empty one and the reason it is empty. `coldStart` is `null` only when a state was read and trusted.
 * The state is a hint, never a fact about the store: a state that is lost, older than the store, or distrusted costs a re-read and nothing else, so it is never an error and never a silent skip.
 * @param options the state file, the store and the run's time and window
 * @param options.statePath the state file's path
 * @param options.storePath the store's path
 * @param options.now the time of this run
 * @param options.since the first day this run reports
 */
export function loadState({ statePath, storePath, now, since }: LoadStateInput): LoadedState {
  const read = trustedState(statePath, storePath);
  return typeof read === "string" ? { state: emptyState({ now, since }), coldStart: read } : { state: read, coldStart: null };
}

/**
 * The state at `statePath` when it can be trusted against the store at `storePath`, else why it cannot. A state is distrusted (read again from zero, and said) when the file shrank,
 * when its first bytes changed, when the file is not valid JSON, when the state is of another version, or when the store is smaller than it was at the last run (a deleted or replaced
 * store would otherwise leave events missing for good).
 * @param statePath the state file's path
 * @param storePath the store's path
 */
function trustedState(statePath: string, storePath: string): IngestState | string {
  if (!existsSync(statePath)) return "no state file: first run against this store";
  const read = parseStateFile(statePath);
  if (!read.ok) return `state file unreadable (${(read.error as Error).message})`;
  const parsed = read.value;
  if (!isCurrentState(parsed)) return `state file is not version ${STATE_VERSION}`;
  const storeBytes = existsSync(storePath) ? statSync(storePath).size : 0;
  if (storeBytes < parsed.storeBytes) return `the store is smaller (${storeBytes} bytes) than at the last run (${parsed.storeBytes}): it was deleted or replaced`;
  return parsed;
}

const isCurrentState = (state: unknown): state is IngestState => isShaped<IngestState>(state) && state.version === STATE_VERSION && typeof state.files === "object" && state.files !== null;

export function emptyState({ now, since }: EmptyStateInput): IngestState {
  return { version: STATE_VERSION, firstRunAt: now, firstRunSince: since, storeBytes: 0, files: {} };
}

/**
 * After a rewrite that made the store smaller: the state's `storeBytes` becomes the file's size, so the store is not read as "deleted or replaced" and the next run does not start cold.
 * Nothing else of the state moves, and a store with no state, or a state that cannot be read (already a cold start), is left as it is.
 * @param storePath the store whose size the state records
 */
export function restampStoreBytes(storePath: string) {
  const statePath = stateFileFor(storePath);
  if (!existsSync(statePath)) return;
  const read = parseStateFile(statePath);
  if (!read.ok || !isShaped<IngestState>(read.value) || typeof read.value.storeBytes !== "number") return;
  saveState(statePath, { ...read.value, storeBytes: statSync(storePath).size });
}

/**
 * Written to a sibling and renamed, so a run killed mid-write leaves the old state, not half of a new one.
 * @param statePath the state file to write
 * @param state the state to save
 */
export function saveState(statePath: string, state: IngestState) {
  mkdirSync(dirname(statePath), { recursive: true });
  const partial = `${statePath}.${process.pid}.tmp`;
  writeFileSync(partial, JSON.stringify(state));
  renameSync(partial, statePath);
}

/**
 * What to do with one transcript. `headMatches` is a thunk because checking it costs a read, which a skipped file must not pay.
 * `settleAt` is when a message held back as possibly still being written has been quiet long enough: a file whose stat has not changed is read again from then.
 * Equal size AND equal mtime is the only condition that skips a file: mtime alone is not enough, because a file that grew within one mtime tick keeps its mtime.
 * @param options the transcript's state, its stat, the time, and a check of its first bytes
 * @param options.entry the transcript's state, if it has one
 * @param options.stat the transcript's size and mtime now
 * @param options.now the time of this run
 * @param options.headMatches whether the transcript's first bytes are unchanged
 */
export function planRead({ entry, stat, now, headMatches }: PlanReadInput): ReadPlan {
  if (!entry) return { action: "from-zero", reason: null };
  const isUnchanged = stat.size === entry.size && stat.mtimeMs === entry.mtimeMs;
  const isSettled = entry.settleAt !== null && now >= entry.settleAt;
  if (isUnchanged && !isSettled) return { action: "skip", reason: null };
  if (stat.size < entry.size) return { action: "from-zero", reason: `shrank from ${entry.size} to ${stat.size} bytes` };
  if (!headMatches()) return { action: "from-zero", reason: "its first bytes changed" };
  return { action: "resume", reason: null };
}
