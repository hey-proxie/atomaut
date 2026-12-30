/**
 * The turns of the store, read from its END: the newest one, and which owed messages have none.
 *
 * THE OWED MESSAGE IS READ FROM THE TAIL of each transcript, and the store's turns are read from ITS tail, back until every owed message is answered: the store is 537 MB and the question is
 * asked every five minutes (a11ign/agent-org#709: after a cold start the file's end holds the oldest turns, so the read goes on until each owed message's turn turns up or the file is exhausted).
 */
import { closeSync, existsSync, fstatSync, openSync, readSync } from "node:fs";

import { attempt } from "../../../lib/attempt.ts";
import { STALE_AFTER_MS } from "../freshness-reading.ts";
import type { Owed } from "../freshness-reading.types.ts";
import type { Chunk, SplitLines, StoredTurn } from "./store-turns.types.ts";

/** The tail read first, and the largest chunk the read grows to while the newest turn found is older than the window or none is found (a long run of `gh_call`s, a cold start's old turns). */
const TAIL_FIRST_BYTES = 1024 * 1024;
const TAIL_LAST_BYTES = 32 * 1024 * 1024;
const TURN_KIND = "\"kind\":\"turn\"";

/**
 * The time of the newest `turn` event, read from the end of the file, or `null` for a store that is absent or holds none. It is the newest by `at`, not the last on the file: one
 * ingest appends its transcripts in directory order, so the last line is not the latest turn. A line that does not parse is the one a writer is in the middle of.
 *
 * A READING OLDER THAN THE WINDOW IS NOT AN ANSWER (a11ign/agent-org#709). Right after a cold start (a `STATE_VERSION` move, a lost state file) the ingest has re-appended every transcript
 * in directory order, so the file's END holds whichever transcripts came last and may be two days old while the newest turn of the store is minutes old on the first line. The read
 * therefore goes on, one chunk further back, until a turn INSIDE the window turns up or the file is exhausted, and `TAIL_LAST_BYTES` is the size of the largest chunk and not a stop.
 * A genuinely stale store reads all of itself (each byte once) and returns the newest it saw; a healthy one stops in the first chunk.
 * @param storePath the store to read
 * @param now the time the window is counted back from, in milliseconds
 */
export function newestTurnAt(storePath: string, now: number = Date.now()): number | null {
  if (!existsSync(storePath)) return null;
  const inWindow = now - STALE_AFTER_MS;
  let newest: number | null = null;
  for (const lines of linesFromEnd(storePath)) {
    newest = newestOfLines(lines, newest);
    if (newest !== null && newest >= inWindow) return newest;
  }
  return newest;
}

function newestOfLines(lines: readonly string[], newest: number | null): number | null {
  let found = newest;
  for (const line of lines) {
    const at = line === "" ? null : turnAtOf(line);
    if (at !== null && isNewerThan(found, at)) found = at;
  }
  return found;
}

function turnAtOf(line: string): number | null {
  try {
    const { at } = JSON.parse(line);
    return typeof at === "number" && line.includes(TURN_KIND) ? at : null;
  } catch {
    return null;
  }
}

/**
 * Whether `at` is newer than the newest turn seen so far: there is none yet, or `at` is past it. PURE.
 * @param newest the newest turn time seen so far, when there is one
 * @param at the turn time just read
 * @returns whether `at` is the newest
 */
function isNewerThan(newest: number | null, at: number): boolean {
  return newest === null || at > newest;
}

/**
 * The whole lines of a store, a chunk at a time from its END: each yield is one chunk's lines in file order, the newest chunk first. A chunk that does not begin the file begins
 * in the middle of a line, which the chunk before it finishes, so a line is yielded only whole. Stopping early closes the file.
 * @param storePath the store to read from its end
 */
function* linesFromEnd(storePath: string): Generator<string[]> {
  const fd = openSync(storePath, "r");
  try {
    yield* chunksFromEnd(fd);
  } finally {
    closeSync(fd);
  }
}

function* chunksFromEnd(fd: number): Generator<string[]> {
  let chunk: Chunk = { end: fstatSync(fd).size, carry: Buffer.alloc(0), lines: [] };
  for (let window = TAIL_FIRST_BYTES; chunk.end > 0; window = Math.min(window * 2, TAIL_LAST_BYTES)) {
    chunk = chunkBefore(fd, chunk, window);
    yield chunk.lines;
  }
}

function chunkBefore(fd: number, { end, carry }: Chunk, window: number): Chunk {
  const start = Math.max(0, end - window);
  const bytes = Buffer.alloc(end - start);
  readSync(fd, bytes, 0, bytes.length, start);
  return { end: start, ...splitAtFirstBreak(Buffer.concat([bytes, carry]), start) };
}

function splitAtFirstBreak(bytes: Buffer, start: number): SplitLines {
  const firstBreak = start > 0 ? bytes.indexOf(10) : -1;
  const carry = start > 0 ? bytes.subarray(0, firstBreak < 0 ? bytes.length : firstBreak) : Buffer.alloc(0);
  const whole = start > 0 ? (firstBreak < 0 ? "" : bytes.toString("utf8", firstBreak + 1)) : bytes.toString("utf8");
  return { carry, lines: whole.split("\n") };
}

/**
 * The owed messages the store has no turn for: each transcript's turn is looked for from the store's end, until a turn of that transcript at or after its owed message turns up
 * (a turn is built from the transcript's last line of the message, so it is never older than the message), or the store is exhausted. A store that is absent holds none of them.
 * @param storePath the store to read
 * @param owed the messages the ingest is owed a turn for
 */
export function unmetOwed(storePath: string, owed: Owed[]): Owed[] {
  const unmet = new Map(owed.map((message) => [message.transcript, message]));
  if (unmet.size > 0 && existsSync(storePath)) dropUntilMet(storePath, unmet);
  return unmet.values().toArray();
}

function dropUntilMet(storePath: string, unmet: Map<string, Owed>): void {
  for (const turn of turnsFromEnd(storePath)) {
    dropMet(unmet, turn);
    if (unmet.size === 0) break;
  }
}

function dropMet(unmet: Map<string, Owed>, turn: StoredTurn) {
  const message = turn.transcript === undefined ? undefined : unmet.get(turn.transcript);
  if (message !== undefined && turn.at >= message.at) unmet.delete(message.transcript);
}

/**
 * Every `turn` line of the store, newest chunk first, as its time and the transcript it was built from (absent for a turn that has none).
 * @param storePath the store to read
 */
function* turnsFromEnd(storePath: string): Generator<StoredTurn> {
  for (const lines of linesFromEnd(storePath)) {
    yield* lines.flatMap((line) => { const turn = storedTurn(line); return turn === null ? [] : [turn]; });
  }
}

/** The turn `line` of the store records, or `null`: it is not a turn's, or it does not parse because it is the line being written. */
function storedTurn(line: string): StoredTurn | null {
  if (!line.includes(TURN_KIND)) return null;
  const parsed = attempt(() => JSON.parse(line));
  const turn = parsed.ok ? parsed.value : null;
  return typeof turn?.at === "number" ? { at: turn.at, transcript: turn.transcript } : null;
}
