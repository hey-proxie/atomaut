/**
 * The nudge memory the stall check keeps in `claim-stalls.json` between ticks: what each row's last reading left behind, and the atomic writes of it.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { readJsonObject, type ClaimFacts, type Reading, type StallState } from "../claim-stall/stall-causes-and-claim-readings.ts";

/**
 * The nudge memory, from `claim-stalls.json`.
 * @param path the memory file's path
 * @param read reads the file's text, `readFileSync` unless a test passes its own
 */
export function readStallState(path: string, read: typeof readFileSync = readFileSync): StallState {
  return readJsonObject(path, read);
}

/**
 * The memory after this tick's readings: a NUDGE is recorded at `now`, a `nudged` row keeps its record (and so does a STALL release
 * that is not yet performed), a `vacating` row (#2747) keeps the tick its session was FIRST found gone (and so does a GONE release
 * that is not yet performed), and every other row -- moving, no longer claimed by that session, or a session that reappeared -- loses
 * its memory, so a row that stalls (or vacates) a second time is a first reading again and not a release on the strength of last
 * week's nudge (or an old absence a listing has since taken back).
 *
 * @param before the StallState
 * @param readings @param {number} now
 * @returns
 */
export function nextStallState(before: StallState, readings: { facts: ClaimFacts; reading: Reading; }[], now: number): StallState {
  const after: StallState = {};
  for (const { facts, reading } of readings) {
    const memory = memoryOf(reading, now);
    if (memory !== null) after[facts.row] = { session: facts.session, ...memory };
  }
  return JSON.stringify(after) === JSON.stringify(before) ? before : after;
}

/** What a reading's marks carry into the memory: whether the holder was idle (#2999), the unanswered-nudge count (agent-org#743), and the tick the holder was first found idle. */
type MemoryMarks = { idle?: boolean; count?: number; idleSince?: number; };

/** What one reading leaves in the memory: when it was nudged, when it was first found idle or gone, and the marks above. */
type MemoryEntry = { nudgedAt?: number; goneSince?: number; idleSince?: number; idle?: boolean; nudges?: number; };

/**
 * What one reading leaves in the memory, or `null` for nothing. A NUDGE is recorded at `now` (`idle` when it was the idle-claimant's, #2999), a
 * `nudged` one keeps its record, an `idle-watch` the tick the holder was first found idle, a `vacating` one the tick it was first found gone.
 *
 * A STALL RELEASE THAT HAS NOT YET BEEN PERFORMED KEEPS ITS MEMORY: `wake.ts` performs it after this tick, may fail (a workspace that will
 * not close, a decline that is refused), and the gate emits the order again next tick -- which must read as the SECOND reading again, not
 * forget the nudge and start a fresh two hours. Once performed the row is no longer claimed and the entry goes with it. A GONE RELEASE THAT HAS
 * NOT YET BEEN PERFORMED keeps its `goneSince` for the same reason.
 * @param reading @param {number} now @returns {{ nudgedAt?: number, goneSince?: number, idleSince?: number, idle?: boolean } | null}
 */
function memoryOf(reading: Reading, now: number): MemoryEntry | null {
  if (reading.kind === "nudge") return { nudgedAt: now, ...idleMarkOf(reading), ...nudgesMarkOf(reading) };
  if (reading.kind === "nudged") return nudgedMemoryOf(reading.nudgedAt, reading);
  if (reading.kind === "idle-watch") return { idleSince: reading.since };
  if (reading.kind === "vacating") return { goneSince: reading.since };
  if (reading.kind !== "release") return null;
  if (reading.why === "stalled" && reading.nudgedAt !== null) return nudgedMemoryOf(reading.nudgedAt, reading);
  if (reading.why === "gone" && reading.since !== undefined) return { goneSince: reading.since };
  return null;
}

/**
 * The memory a reading whose holder was nudged leaves: its `nudgedAt`, the idle and count marks, and its `idleSince` when it has one.
 * @param nudgedAt when the nudge was sent
 * @param reading the reading's marks
 */
function nudgedMemoryOf(nudgedAt: number, reading: MemoryMarks): MemoryEntry {
  return { nudgedAt, ...idleMarkOf(reading), ...nudgesMarkOf(reading), ...(reading.idleSince === undefined ? {} : { idleSince: reading.idleSince }) };
}

/**
 * The idle mark (#2999) a memory keeps when the reading's holder was idle, and nothing otherwise.
 * @param reading the reading's marks
 */
function idleMarkOf(reading: MemoryMarks): { idle: true } | {} {
  return reading.idle === true ? { idle: true } : {};
}

/**
 * The unanswered-nudge count (agent-org#743) a memory keeps: ABSENT is 1, so the first nudge of a stall writes what it always wrote.
 * @param reading the reading's marks
 */
function nudgesMarkOf(reading: MemoryMarks): { nudges: number } | {} {
  return reading.count !== undefined && reading.count > 1 ? { nudges: reading.count } : {};
}

/**
 * The memory is written through {@link writeJsonObject}.
 * @param path the memory file's path
 * @param state the memory to write
 * @param writer writes the text, `writeFileSync` unless a test passes its own
 */
export function writeStallState(path: string, state: StallState, writer: (path: string, data: string) => void = writeFileSync) {
  writeJsonObject(path, state, writer);
}

/**
 * Write a memory ATOMICALLY (a temp file and a rename), because two processes read these files -- the gate and the tick -- and a
 * half-written one must read as the previous one, and never as an empty object.
 * @param path the file's path
 * @param state the object written as JSON
 * @param writer writes the text, so a test writes nowhere
 */
export function writeJsonObject(path: string, state: object, writer: (path: string, data: string) => void = writeFileSync) {
  mkdirSync(dirname(path), { recursive: true });
  writer(`${path}.tmp`, `${JSON.stringify(state)}\n`);
  renameSync(`${path}.tmp`, path);
}
