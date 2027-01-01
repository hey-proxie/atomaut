// @ts-check
/** module: a run's Claude transcript: finding it, and what its end says of the allowance */
import { open, stat } from "node:fs/promises";

import { lastSaidInTail, spentIn, TRANSCRIPT_TAIL_BYTES } from "../../../accounts/account-limit-message.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { findTranscript } from "../../pool/pool-transcripts.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { AllowanceRead, TranscriptMemory, TranscriptRead, TranscriptSearch } from "../allowance.types.ts";
import { CLEAR, spentRead, UNKNOWN } from "./read-results.ts";
import { remember } from "./remember.ts";

/** How long a session whose transcript was not found is not looked for again: finding one lists every project, and it is not done on every pass. */
const MISS_RETRY_MS = 60_000;

/** Each pool's memory of its transcripts, kept with the pool and dropped with it. */
const memories = new WeakMap<PoolContext, TranscriptMemory>();

/**
 * What the run's transcript says of its allowance. A limit said before the run started is not this run's, so it reads clear. One that cannot be found or read, or whose tail holds no entry that
 * can be read, is unknown: it neither starts a hold nor drops one. A round that resumes a session which ended on the limit has not been refused yet.
 *
 * @param context the pool's context, which finds the transcript
 * @param entry the run's entry on the queue
 */
export async function transcriptAllowance(context: PoolContext, entry: Entry): Promise<AllowanceRead> {
  try {
    const path = transcriptOf(context, entry);
    return path === null ? UNKNOWN : allowanceSaid(entry, await readTranscript(context, path));
  } catch {
    return UNKNOWN;
  }
}

/**
 * The last thing said in the run's transcript, or null when none can be read.
 *
 * @param context the pool's context, which finds the transcript
 * @param entry the run's entry on the queue
 */
export async function transcriptSaid(context: PoolContext, entry: Entry): Promise<TranscriptRead["said"]> {
  try {
    const path = transcriptOf(context, entry);
    return path === null ? null : await saidIn(context, path);
  } catch {
    return null;
  }
}

async function saidIn(context: PoolContext, path: string): Promise<TranscriptRead["said"]> {
  const { said } = await readTranscript(context, path);
  return said;
}

function allowanceSaid(entry: Entry, { said }: TranscriptRead): AllowanceRead {
  if (said === null) return UNKNOWN;
  return said.spent !== null && said.at >= (entry.startedAt ?? 0) ? spentRead(said.spent) : CLEAR;
}

/**
 * What the end of a transcript says: its last conversation entry, with the allowance it said was spent, or null when there is none to read. Read again only when the file changed.
 *
 * @param context the pool's context, which keeps what was last read
 * @param path the transcript's file
 */
async function readTranscript(context: PoolContext, path: string): Promise<TranscriptRead> {
  const { size, mtimeMs } = await stat(path);
  const { reads } = memoryOf(context);
  const last = reads.get(path);
  if (last !== undefined && last.size === size && last.mtimeMs === mtimeMs) return last;
  const said = lastSaidInTail(await tailOf(path, size));
  const read = { size, mtimeMs, said: said === null ? null : { spent: said.role === "assistant" ? spentIn(said) : null, at: said.at, role: said.role, ...(said.unanswered && { unanswered: true as const }) } };
  remember(reads, path, read);
  return read;
}

async function tailOf(path: string, size: number): Promise<string> {
  const length = Math.min(size, TRANSCRIPT_TAIL_BYTES);
  await using file = await open(path, "r");
  const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, size - length);
  return buffer.toString("utf8", 0, bytesRead);
}

function memoryOf(context: PoolContext): TranscriptMemory {
  const held = memories.get(context) ?? { paths: new Map(), misses: new Map(), reads: new Map() };
  memories.set(context, held);
  return held;
}

/** The transcript of the run's Claude session, or null when herdr names none or Claude Code has not written one yet. A session not found is looked for again after {@link MISS_RETRY_MS}.
 *
 * @param context the pool's context, which names each run's session
 * @param entry the run's entry on the queue
 */
export function transcriptOf(context: PoolContext, entry: Entry): string | null {
  const id = entry.workspace === undefined ? undefined : context.claudeSessions.get(entry.workspace);
  if (id === undefined) return null;
  const { paths, misses } = memoryOf(context);
  const known = paths.get(id);
  if (known !== undefined) return known;
  const missed = misses.get(id);
  if (missed !== undefined && context.now() - missed < MISS_RETRY_MS) return null;
  return searchTranscript({ context, id, paths, misses });
}

function searchTranscript({ context, id, paths, misses }: TranscriptSearch): string | null {
  const found = findTranscript(context.transcripts, id);
  if (found === null) remember(misses, id, context.now());
  else remember(paths, id, found);
  return found;
}
