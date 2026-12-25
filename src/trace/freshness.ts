#!/usr/bin/env node
/**
 * a11ign/agent-org#498: IS THE TRACE STORE CURRENT, AND WHO IS TOLD WHEN IT IS NOT (chairman, a11ign/a11ign#4437, class `metrics-outage`: "a trace-freshness signal. If no
 * `turn` event lands for 10 minutes while any session is working, raise an incident to the owning seat").
 *
 * WHY A CLOCK OF ITS OWN. The transcripts reached the store only as a side effect of a `trace` command that reads it, and the one unit that runs one on a clock, the pages
 * publisher, regenerates only when a head of `main` moved or its last publication is an hour old. So the store's freshness was the cadence of merges, and a quiet hour was a
 * blind hour. `a11ign-trace-ingest.timer` runs THIS FILE every five minutes: it ingests (`trace -- --ingest`, in a child, so a failing ingest cannot stop the check that follows
 * it) and then asks the question below.
 *
 * THE RULE, WHAT IS OWED (a11ign/agent-org#1570, metrics-outage repeat of 2026-10-16). STALE is not "no turn anywhere for ten minutes": a long tool call is a session that writes no
 * message for ten minutes and is healthy, and the store's newest turn is then ten minutes old with nothing owed. The ingest is OWED a turn for a message it has had two runs to turn:
 * the hold-back (`QUIET_MS`, store.ts) keeps a message out of the run that reads it, so it is turned on the run after, one interval (five minutes, the unit's timer) later. A message
 * is owed once it was past the hold-back at the PREVIOUS run, i.e. `QUIET_MS + INGEST_EVERY_MS` (ten minutes) old now. The store is STALE when a transcript's newest owed message has
 * NO turn of its own in the store. Only a turn-producing message is one: a Claude `assistant` line with its `message.usage` (the store builds a turn from it), or a Codex
 * `token_usage_record`. A tool call's result is a `user` line that produces no turn, so a call that runs for ten minutes owes nothing until its own turn is due.
 * A TOUCHED FILE IS NOT A MESSAGE (a11ign/a11ign#928, three false incidents on 2026-10-10): a session that has finished its last message still rewrites its `last-prompt` and
 * `cost-state` lines, which carry no timestamp and no message, so its file moves while it produces no turn. The test reads the timestamp of the line, never the file's mtime,
 * and the mtime is only the cheap "could it hold one" filter in front of reading it.
 * THE OWED MESSAGE IS READ FROM THE TAIL of each transcript, and the store's turns are read from ITS tail, back until every owed message is answered: the store is 537 MB and the question is
 * asked every five minutes (a11ign/agent-org#709: after a cold start the file's end holds the oldest turns, so the read goes on until each owed message's turn turns up or the file is exhausted).
 * A message is owed only inside a window (`OWED_WINDOW_MS`) of the ten-minute mark: an owed message older than that is not evidence that the ingest is failing now.
 * THE CLOCK IS READ BEFORE THE INGEST (a11ign/agent-org#1091, see `ingestThenCheck`): the ingest held a message back against ITS start, so the check judges "owed" against that same reading.
 *
 * ONE INCIDENT PER EPISODE. An episode OPENS the first run the store is stale and ENDS only when a `turn` is inside the window again: a run that finds the store old and nobody
 * working changes nothing, so an outage that spans a quiet hour is one incident and not two. Each of the two effects (the comment on the standing row, the order to the owning seat)
 * is remembered separately and a REFUSED one is tried again next run, so a failed `gh` neither loses the incident nor sends the order twice.
 */
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { rolloutId } from "./codex-turns.ts";
import { hostEffects, INCIDENT_ROW, OWNER_SEAT, SENDER } from "./freshness-effects.ts";
import { leaseTrace } from "./memory-share.ts";
import type { Deferral } from "./freshness-run.ts";
import { QUIET_MS } from "./store.ts";
import { attempt } from "../lib/attempt.ts";
import { episodeFileFor, landed, NO_EPISODE, readEpisode, writeEpisode, type Episode } from "./episode-record.ts";
import { incidentComment, incidentOrder, MS_PER_MINUTE, STALE_AFTER_MS, type Freshness, type Owed } from "./freshness-reading.ts";

export { hostEffects, INCIDENT_ROW, OWNER_SEAT, SENDER };
export { episodeFileFor, NO_EPISODE, type Episode } from "./episode-record.ts";
export { freshnessLine, incidentComment, incidentOrder, INCIDENT_CLASS, STALE_AFTER_MS, type Freshness, type Owed } from "./freshness-reading.ts";

/** The tail read first, and the largest chunk the read grows to while the newest turn found is older than the window or none is found (a long run of `gh_call`s, a cold start's old turns). */
const TAIL_FIRST_BYTES = 1024 * 1024;
const TAIL_LAST_BYTES = 32 * 1024 * 1024;
const TURN_KIND = "\"kind\":\"turn\"";
/** The tail of a transcript read first for its newest message, and the most it grows to when that tail holds none (a last line of one huge tool result). */
const TRANSCRIPT_TAIL_FIRST_BYTES = 256 * 1024;
const TRANSCRIPT_TAIL_LAST_BYTES = 32 * 1024 * 1024;
/** `type` of a record that is a message: Claude Code's two, and Codex's `response_item` (a Codex rollout has no bookkeeping line that rewrites itself after the last item). */
const MESSAGE_TYPES = new Set(["assistant", "user", "response_item"]);
/** The ingest timer's interval (host-units.ts runs this unit every five minutes): one run holds a message back, the next one turns it. */
export const INGEST_EVERY_MS = 5 * MS_PER_MINUTE;
/** A message is owed a turn once it was past the hold-back at the PREVIOUS run: the hold-back plus one interval before the check (ten minutes). */
export const OWED_AFTER_MS = QUIET_MS + INGEST_EVERY_MS;
/** Owed messages are looked for this far back from `OWED_AFTER_MS` and no further: a message older than the window is not evidence that the ingest is failing now. */
const OWED_WINDOW_MS = STALE_AFTER_MS;
/** A cold start (a lost state file) re-reads every transcript, which is minutes; the unit's own limit is above this. */
const INGEST_TIMEOUT_MS = 20 * MS_PER_MINUTE;
const TRACE = join(dirname(fileURLToPath(import.meta.url)), "trace.ts");

export type TranscriptRoot = { dir: string; depth: number; optional?: boolean };

/**
 * A line the ingest turns into a `turn`: a Claude `assistant` line with its `message.usage` (the store builds the turn from it), or a Codex `token_usage_record` with its `response_id`. A user line, a tool's result included, makes no turn.
 * @param record one parsed line of a transcript
 */
const producesTurn = (record: any): boolean => (record?.type === "assistant" && !!record.message?.usage) || (record?.type === "token_usage_record" && !!record.payload?.usage && !!record.payload?.response_id);

/** Each effect may be async and may throw; a refusal is the effect's own to name. */
export type Effects = { comment: (body: string) => void | Promise<void>; order: (text: string) => void | Promise<void>; log: (line: string) => void };

/** The unit (never awaited at the top level, since `freshness-run.ts` imports this module): lease, ingest, then check. The exit code is the ingest's, so a unit that cannot ingest shows FAILED; a stale store is reported by the incident and is not a failed unit, and neither is an ingest put off. */
async function main() {
  const given = process.argv.slice(2).filter((word) => word !== "--");
  const storePath = await storePathOf(given);
  const log = (line: string) => process.stderr.write(`${line}\n`);
  const { freshnessRun } = await import("./freshness-run.ts");
  const { said, failed } = await freshnessRun(freshnessInputs(storePath, log));
  process.stdout.write(`${said}\n`);
  if (failed !== null) {
    log(`trace freshness: ${failed}`);
    process.exitCode = 1;
  }
}

async function storePathOf(given: string[]): Promise<string> {
  const store = given.indexOf("--store");
  const { defaultStore } = await import("./otel-receiver.ts");
  return store !== -1 ? given[store + 1] : defaultStore();
}

function freshnessInputs(storePath: string, log: (line: string) => void) {
  return {
    storePath, roots: transcriptRoots(), effects: hostEffects(log), lease: () => leaseTrace("trace-ingest"),
    ingest: () => spawnSync(process.execPath, [TRACE, "--", "--ingest", "--store", storePath], { stdio: "inherit", timeout: INGEST_TIMEOUT_MS }),
  };
}

/**
 * ONE RUN OF THE UNIT: the clock is read ONCE, BEFORE the ingest, and that reading is the `now` of `storeFreshness` (a11ign/agent-org#1091). The ingest
 * holds a message back against the clock it started on, so a message is "owed a turn" only if it was `OWED_AFTER_MS` old at THAT reading. A `now` taken after the ingest returns is later by
 * what the ingest took, and a message that was held back by design (4:58 old at the start) is 5:18 old at the check and is counted as owed: a false STALE for a session that spoke once after
 * a quiet spell, whose worst-case turn latency (the hold-back plus the five-minute timer) is already the whole ten-minute window. The reading is therefore as of the ingest's start; an
 * ingest that runs long makes it older, and the next run, five minutes on, reads again. `clock` and `ingest` are injected so a test can move time during the ingest.
 * @param options what the ingest and its check read and write
 * @param options.storePath the store the ingest writes
 * @param options.roots the roots the transcripts live under
 * @param options.effects what the incident does
 * @param options.ingest the ingest to run
 * @param options.clock the clock the reading is taken from
 */
export async function ingestThenCheck<Ingested>({ storePath, roots, effects, ingest, clock = Date.now }: { storePath: string; roots: TranscriptRoot[]; effects: Effects; ingest: () => Ingested; clock?: () => number; }): Promise<{ reading: Freshness; raised: string[]; ingested: Ingested; }> {
  const now = clock();
  const ingested = ingest();
  const { reading, raised } = await checkAndRaise({ storePath, now, roots, effects });
  return { reading, raised, ingested };
}

/**
 * ONE CHECK: the episode this reading leaves, written BEFORE the effects (a run killed between the two raises it again, and does not lose it), then each effect that has not landed,
 * then the episode with what landed. `raised` names the effects sent this run. A `deferral` is said in the incident.
 * @param options what the check reads and writes
 * @param options.storePath the store the episode belongs to
 * @param options.now the time of the reading, in milliseconds
 * @param options.roots the roots the transcripts live under
 * @param options.effects what the incident does
 * @param options.deferral the ingest put off, when it was
 */
export async function checkAndRaise({ storePath, now, roots, effects, deferral }: { storePath: string; now: number; roots: TranscriptRoot[]; effects: Effects; deferral?: Deferral; }): Promise<{ reading: Freshness; episode: Episode; raised: string[]; }> {
  const reading = storeFreshness({ storePath, now, roots });
  const path = episodeFileFor(storePath);
  const episode = advance(readEpisode(path, effects.log), reading, now);
  writeEpisode(path, episode);
  if (!episode.open || episode.since === null) return { reading, episode, raised: [] };
  const sent = await sendIncidentEffects({ reading, episode, since: episode.since, deferral, effects });
  const after = { ...episode, commented: sent.commented, ordered: sent.ordered };
  writeEpisode(path, after);
  return { reading, episode: after, raised: sent.raised };
}

async function sendIncidentEffects({ reading, episode, since, deferral, effects }: { reading: Freshness; episode: Episode; since: number; deferral?: Deferral; effects: Effects; }): Promise<{ commented: boolean; ordered: boolean; raised: string[]; }> {
  const raised: string[] = [];
  const commented = episode.commented || await landed(`comment on #${INCIDENT_ROW}`, () => effects.comment(incidentComment(reading, since, deferral)), effects.log);
  if (commented && !episode.commented) raised.push("comment");
  const ordered = episode.ordered || await landed(`order to ${OWNER_SEAT}`, () => effects.order(incidentOrder(reading, since, deferral)), effects.log);
  if (ordered && !episode.ordered) raised.push("order");
  return { commented, ordered, raised };
}

/**
 * PURE. The episode after this reading. A stale store (an owed message with no turn) opens one, once: an open episode stays as it is, `since` and the effects already sent included.
 * A store that is not stale and has a turn inside the window ends it. Otherwise the reading changes nothing: a quiet store with no owed message is neither an incident nor its end.
 * @param previous the episode before this reading
 * @param reading the freshness of the store
 * @param now the time of the reading, in milliseconds
 */
export function advance(previous: Episode, reading: Freshness, now: number): Episode {
  if (reading.stale) return previous.open ? previous : { open: true, since: now, commented: false, ordered: false };
  if (reading.ageMs !== null && reading.ageMs <= STALE_AFTER_MS) return NO_EPISODE;
  return previous;
}

/**
 * Stale is an owed message with no turn (`unmet`, see the header). `ageMs` is `null` for a store with no turn at all; that alone is not stale, since an owed message is what makes it so.
 * @param options what the reading reads
 * @param options.storePath the store to read
 * @param options.now the time of the reading, in milliseconds
 * @param options.roots the roots the transcripts live under
 */
export function storeFreshness({ storePath, now, roots }: { storePath: string; now: number; roots: TranscriptRoot[]; }): Freshness {
  const newest = newestTurnAt(storePath, now);
  const ageMs = newest === null ? null : Math.max(0, now - newest);
  const unmet = unmetOwed(storePath, owedTurns({ roots, now }));
  return { newestTurnAt: newest, ageMs, working: sessionsWorking({ roots, now }), unmet, stale: unmet.length > 0 };
}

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
    if (at !== null && newerThan(found, at)) found = at;
  }
  return found;
}

function turnAtOf(line: string): number | null {
  try {
    const { at } = JSON.parse(line);
    return line.includes(TURN_KIND) && typeof at === "number" ? at : null;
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
function newerThan(newest: number | null, at: number): boolean {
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

/** A chunk's whole `lines`, where the one before it stops (`end`), and `carry`: the head of the line this chunk began in the middle of, which that one finishes. */
type Chunk = { end: number; carry: Buffer; lines: string[] };

function chunkBefore(fd: number, { end, carry }: Chunk, window: number): Chunk {
  const start = Math.max(0, end - window);
  const bytes = Buffer.alloc(end - start);
  readSync(fd, bytes, 0, bytes.length, start);
  return { end: start, ...splitAtFirstBreak(Buffer.concat([bytes, carry]), start) };
}

function splitAtFirstBreak(bytes: Buffer, start: number): { carry: Buffer; lines: string[] } {
  const firstBreak = start > 0 ? bytes.indexOf(10) : -1;
  const carry = start > 0 ? bytes.subarray(0, firstBreak < 0 ? bytes.length : firstBreak) : Buffer.alloc(0);
  const whole = start > 0 ? (firstBreak < 0 ? "" : bytes.toString("utf8", firstBreak + 1)) : bytes.toString("utf8");
  return { carry, lines: whole.split("\n") };
}


type TimedRecord = { at: number; record: any };
type Wanted = { by: number; wanted: (record: any) => boolean };


/**
 * The messages the ingest is owed a turn for, one at most per transcript: the newest owed message of each transcript under `roots` (see `owedOf`).
 * @param options what the reading reads
 * @param options.roots the roots the transcripts live under
 * @param options.now the time of the reading, in milliseconds
 */
export function owedTurns({ roots, now }: { roots: TranscriptRoot[]; now: number; }): Owed[] {
  const owed: Owed[] = [];
  for (const path of transcriptPaths(roots)) {
    const message = owedOf(path, now);
    if (message !== null) owed.push(message);
  }
  return owed;
}

/**
 * Every `.jsonl` a root holds at its depth, as `sessionsWorking` walks them; an optional root that is absent holds none.
 * @param roots the roots to walk
 */
function* transcriptPaths(roots: TranscriptRoot[]): Generator<string> {
  for (const { dir, depth, optional } of roots) {
    if (optional && !existsSync(dir)) continue;
    yield* jsonlPathsUnder(dir, depth);
  }
}

function* jsonlPathsUnder(dir: string, depth: number): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (depth > 0 && entry.isDirectory()) yield* jsonlPathsUnder(path, depth - 1);
    else if (depth <= 0 && entry.name.endsWith(".jsonl")) yield path;
  }
}

/**
 * The message of one transcript the ingest is owed a turn for, or `null`: its newest turn-producing line at or before the ten-minute mark, when that line is inside the window.
 * The file's mtime is only the cheap filter (a message written before the window cannot be inside it); the line's own timestamp is the test. A Claude transcript's turns are keyed by the file's name
 * (store.ts `transcriptId`); a Codex rollout's by its uuid, and one with no uuid has no key and is not owed.
 * @param path the transcript to check
 * @param now the time the check is made at, in milliseconds
 */
function owedOf(path: string, now: number): Owed | null {
  const since = now - OWED_AFTER_MS - OWED_WINDOW_MS;
  const modified = statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  if (modified < since) return null;
  const found = newestTurnLine(path, now - OWED_AFTER_MS);
  if (found === null || found.at < since) return null;
  const transcript = found.record.type === "assistant" ? basename(path, ".jsonl") : rolloutId(path);
  return transcript ? { transcript, at: found.at } : null;
}

/**
 * The newest turn line of a transcript at or before `by`; a transcript gone between the listing and the read holds none.
 * @param path the transcript to read
 * @param by the newest time a turn may have, in milliseconds
 */
function newestTurnLine(path: string, by: number): ReturnType<typeof newestLineAt> {
  try {
    return newestLineAt(path, by, producesTurn);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw cause;
  }
}

/** The newest line of a transcript that `wanted` accepts and that is at or before `by`, with its time, read from the tail of `path`; `null` when none is found. */
function newestLineAt(path: string, by: number, wanted: Wanted["wanted"]): TimedRecord | null {
  const fd = openSync(path, "r");
  try {
    return newestInGrowingTail(fd, { by, wanted });
  } finally {
    closeSync(fd);
  }
}

function newestInGrowingTail(fd: number, accept: Wanted): TimedRecord | null {
  const size = fstatSync(fd).size;
  for (let window = TRANSCRIPT_TAIL_FIRST_BYTES; ; window *= 2) {
    const newest = newestOf(tailLines(fd, size, Math.min(size, window)), accept);
    if (newest !== null || window >= size || window >= TRANSCRIPT_TAIL_LAST_BYTES) return newest;
  }
}

/** The lines in the last `length` bytes of the `size`-byte file open at `fd`. A window that does not begin the file begins in the middle of a line, which is dropped. */
function tailLines(fd: number, size: number, length: number): string[] {
  const bytes = Buffer.alloc(length);
  readSync(fd, bytes, 0, length, size - length);
  const lines = bytes.toString("utf8").split("\n");
  if (length < size) lines.shift();
  return lines;
}

function newestOf(lines: string[], accept: Wanted): TimedRecord | null {
  let newest: TimedRecord | null = null;
  for (const line of lines) {
    const found = line.includes("\"timestamp\"") ? acceptedLine(line, accept) : null;
    if (found !== null && found.at > (newest?.at ?? -Infinity)) newest = found;
  }
  return newest;
}

/** `line` as `accept` takes it. A line that does not parse is the one a writer is in the middle of. */
function acceptedLine(line: string, accept: Wanted): TimedRecord | null {
  const taken = attempt(() => acceptedRecord(JSON.parse(line), accept));
  return taken.ok ? taken.value : null;
}

function acceptedRecord(record: any, { by, wanted }: Wanted): TimedRecord | null {
  if (!wanted(record) || typeof record.timestamp !== "string") return null;
  const at = Date.parse(record.timestamp);
  return !Number.isNaN(at) && at <= by ? { at, record } : null;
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
  return [...unmet.values()];
}

function dropUntilMet(storePath: string, unmet: Map<string, Owed>): void {
  for (const turn of turnsFromEnd(storePath)) {
    dropMet(unmet, turn);
    if (unmet.size === 0) break;
  }
}

type StoredTurn = { at: number; transcript?: string };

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

/**
 * Whether any session is working: a `.jsonl` exactly `depth` directories under a root that holds a message line inside the window AND past the hold-back, `QUIET_MS` old or
 * more, which is the one the ingest is owed a turn for. A message younger than that is held back by design and is not evidence of anything. A file not modified inside the window
 * cannot hold such a line, so it is not opened; one that was modified is opened, because a modification alone is not a message. A root that is not optional and cannot be read THROWS:
 * "could not tell whether anyone is working" is never reported as "nobody is".
 * @param options what the check reads
 * @param options.roots the roots the transcripts live under
 * @param options.now the time the window is counted back from, in milliseconds
 * @param options.windowMs how far back a message may be, in milliseconds
 */
export function sessionsWorking({ roots, now, windowMs = STALE_AFTER_MS }: { roots: TranscriptRoot[]; now: number; windowMs?: number; }): boolean {
  const since = now - windowMs;
  const written = (dir: string, depth: number): boolean => readdirSync(dir, { withFileTypes: true }).some((entry) => {
    const path = join(dir, entry.name);
    if (depth > 0) return entry.isDirectory() && written(path, depth - 1);
    return entry.name.endsWith(".jsonl") && wroteSettledMessage(path, since, now);
  });
  return roots.some(({ dir, depth, optional }) => (optional && !existsSync(dir) ? false : written(dir, depth)));
}

function wroteSettledMessage(path: string, since: number, now: number): boolean {
  const modified = statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  if (modified < since) return false;
  return holdsMessageSince(path, since, now - QUIET_MS);
}

/**
 * Whether a transcript holds a message from `since` on, at or before `by`. A transcript gone between the listing and the read holds none; any other refusal is thrown, so a transcript that cannot be read is
 * "could not tell", never "nobody is".
 * @param path the transcript to read
 * @param since the earliest time a message may have, in milliseconds
 * @param by the newest time a message may have, in milliseconds
 */
function holdsMessageSince(path: string, since: number, by: number): boolean {
  try {
    return (newestMessageAt(path, by) ?? 0) >= since;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException)?.code === "ENOENT") return false;
    throw cause;
  }
}

/**
 * The time of the newest message line of a transcript at or before `by`, read from its end, or `null` when the tail holds none. A message line is a Claude Code `assistant` or `user`
 * record with a timestamp of its own, or a Codex `response_item`; `last-prompt`, `cost-state`, `attachment` and the rest are bookkeeping a session rewrites after its last message. A
 * transcript is written in order, so the newest message in the tail is the last one, and a line that does not parse is the one a writer is in the middle of. A message after `by` is
 * skipped and the read goes on back, so a tail that holds only messages inside the hold-back grows to the owed message behind them.
 * @param path the transcript to read
 * @param by the newest time a message may have, in milliseconds
 */
export function newestMessageAt(path: string, by: number = Infinity): number | null {
  return newestLineAt(path, by, (record) => MESSAGE_TYPES.has(record?.type))?.at ?? null;
}

/**
 * Where a transcript lives, as `trace.ts` reads them: Claude Code at `projects/<project>/<id>.jsonl`, Codex at `sessions/<year>/<month>/<day>/rollout-*.jsonl`; Codex may be absent.
 * @param home the user's home directory
 */
export function transcriptRoots(home: string = homedir()): TranscriptRoot[] {
  return [{ dir: join(home, ".claude", "projects"), depth: 1 }, { dir: join(home, ".codex", "sessions"), depth: 3, optional: true }];
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) void main();
