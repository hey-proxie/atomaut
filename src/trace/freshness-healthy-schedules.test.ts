// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no test here calls `gh`; `ingestTranscripts` is the transcript half of a run and never reaches GitHub
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { stateFileFor } from "./ingest-state.ts";
import { freshnessLine, storeFreshness } from "./freshness.ts";
import type { Freshness } from "./freshness.ts";
import { ingestTranscripts } from "./trace.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";

const ROW_REPO = "a11ign/a11ign";
const MINUTE = 60 * 1000;
const TICK = 5 * MINUTE;
/** The transcript starts ten minutes before the first tick, so the first burst has settled by then: a store with no turn yet is a start-up, not a healthy steady state. */
const START = Date.parse("2026-10-04T23:50:00Z");
const FIRST_TICK = START + 3 * TICK;
/**
 * Each schedule is made from a seed, and the test names it, so a failure replays with the same seed. A new shape goes in the generator, `schedule()`, and not in a
 * hand-written fixture: the generator is what found the shapes the fixtures missed. Everything here is under one temporary directory; nothing reads the real store or GitHub.
 */
const SEEDS = Array.from({ length: 200 }, (_, index) => index + 1);
const CYCLES = 6;
/** The turns of the old rollout, and what pads each one's id: together past the mebibyte `oldRollout` owes the reader, which the assertion below holds. */
const OLD_TURNS = 300;
const OLD_ID_TAIL = "x".repeat(4000);
assert.ok(OLD_TURNS * OLD_ID_TAIL.length > 1024 * 1024, "the old turns are more than the reader's first tail");

const iso = (ms: number) => new Date(ms).toISOString();
const usage = (output: number) => ({ input_tokens: 2, output_tokens: output, cache_read_input_tokens: 6448, cache_creation_input_tokens: 100, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 100 } });
const block = (timestamp: string, id: string, output = 50) => JSON.stringify({
  type: "assistant", timestamp, requestId: `req_${id}`, message: { id, model: "claude-sonnet-5-5", role: "assistant", content: [{ type: "text", text: "x" }], usage: usage(output) },
});
const toolResult = (timestamp: string) => JSON.stringify({ type: "user", timestamp, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] } });
const bookkeeping = (k: number) => (k % 2 === 0 ? JSON.stringify({ type: "last-prompt", lastPrompt: "x", sessionId: "s" }) : JSON.stringify({ type: "cost-state", sessionId: "s", totalCostUSD: 1 }));

/** One line of a transcript and the moment it is written. */
type Line = { at: number; text: string };
type Schedule = {
  seed: number;
  lines: Line[];
  /** The #704 shape: the session finished at this moment and only its bookkeeping was rewritten after it. */
  finishedAt: number | null;
  /** The #709 shape: the state file and the store are lost just before the ingest at this tick, and the rebuild ends with an old Codex rollout. */
  coldAt: number | null;
  /** The start of each burst after the first, with the silence before it. */
  restarts: { at: number; silence: number }[];
  end: number;
};

/**
 * The healthy schedule of one seed: `CYCLES` bursts of 1 to 100 messages over up to ten minutes, each after a quiet of up to thirty minutes. With probability 0.3 the session
 * finishes after its last burst and rewrites its bookkeeping every two to five minutes for the next half hour (#704). With probability 0.3 the state file and the store are lost at a tick in the
 * middle of the schedule (#709). Every number comes from the seed. A schedule is a seed, so a failure replays with the same seed.
 * @param seed the seed every number of the schedule is drawn from
 */
function schedule(seed: number): Schedule {
  const rand = prng(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const writing: Writing = { seed, int, lines: [], id: 0, last: START };
  const restarts: Schedule["restarts"] = [];
  for (let cycle = 0; cycle < CYCLES; cycle += 1) {
    const clock = cycle > 0 ? restartAfterQuiet(writing.last, int, restarts) : START;
    writeBurst(writing, clock);
  }
  const { lines, last } = writing;
  const finishedAt = rand() < 0.3 ? last : null;
  if (finishedAt !== null) {
    let at = finishedAt;
    for (let k = 0; (at += int(2, 5) * MINUTE) <= finishedAt + 30 * MINUTE; k += 1) lines.push({ at, text: bookkeeping(k) });
  }
  const end = Math.max(...lines.map((line) => line.at));
  const tickCount = Math.ceil((end - FIRST_TICK) / TICK) + 1;
  const coldAt = rand() < 0.3 ? FIRST_TICK + TICK * int(0, tickCount - 1) : null;
  lines.sort((a, b) => a.at - b.at);
  return { seed, lines, finishedAt, coldAt, restarts, end };
}

type Harness = ReturnType<typeof driver>;
type Writing = { seed: number; int: (lo: number, hi: number) => number; lines: Line[]; id: number; last: number };

function restartAfterQuiet(after: number, int: Writing["int"], restarts: Schedule["restarts"]) {
  const quiet = int(0, 30 * 60) * 1000;
  restarts.push({ at: after + quiet, silence: quiet });
  return after + quiet;
}

/**
 * Writes one burst of messages from `clock`. A tool result follows its call by a second and only when a later message comes after that second, and a burst ends on an assistant message, since Claude Code answers every tool result.
 * @param accumulator the schedule being written
 * @param clock the time the burst starts
 */
function writeBurst(accumulator: Writing, clock: number) {
  const count = accumulator.int(1, 100);
  const span = accumulator.int(0, 10 * 60) * 1000;
  const offsets = Array.from({ length: count }, () => accumulator.int(0, span)).sort((a, b) => a - b);
  for (const [index, offset] of offsets.entries()) {
    writeMessage(accumulator, clock + offset);
    if (accumulator.id % 4 === 0 && index < offsets.length - 1 && offsets[index + 1] > offset + 1000) writeToolResult(accumulator, clock + offset + 1000);
  }
}

function writeMessage(accumulator: Writing, at: number) {
  accumulator.id += 1;
  accumulator.lines.push({ at, text: block(iso(at), `msg_${accumulator.seed}_${accumulator.id}`) });
  accumulator.last = Math.max(accumulator.last, at);
}

function writeToolResult(accumulator: Writing, at: number) {
  accumulator.lines.push({ at, text: toolResult(iso(at)) });
  accumulator.last = Math.max(accumulator.last, at);
}

/**
 * A mulberry32 generator: the same seed gives the same schedule on every run, so a failing seed replays.
 * @param seed the seed of the generator
 */
function prng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let scrambled = state;
    scrambled = Math.imul(scrambled ^ (scrambled >>> 15), scrambled | 1);
    scrambled ^= scrambled + Math.imul(scrambled ^ (scrambled >>> 7), scrambled | 61);
    return ((scrambled ^ (scrambled >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Drives one schedule: the writer appends every line written by `now`, the ingest runs, and the check reads the store with the same `now`.
 * @param timetable the schedule to drive
 */
function driver(timetable: Schedule) {
  const disk = world(timetable.seed);
  if (timetable.coldAt !== null) oldRollout(disk.codexRoot);
  let pending = [...timetable.lines];
  let written = START;
  const write = (now: number) => {
    const due: Line[] = [];
    while (pending.length > 0 && pending[0].at <= now) due.push(pending.shift() as Line);
    if (due.length === 0) return;
    appendFileSync(disk.transcript, `${due.map((line) => line.text).join("\n")}\n`);
    written = Math.max(written, ...due.map((line) => line.at));
    utimesSync(disk.transcript, new Date(written), new Date(written));
  };
  const queue = (lines: Line[]) => {
    pending = [...pending, ...lines].sort((a, b) => a.at - b.at);
  };
  const ingest = (now: number) => ingestTranscripts({ root: disk.root, codexRoot: disk.codexRoot, since: 0, ledger: [], rowRepo: ROW_REPO, storePath: disk.storePath, now });
  const check = (now: number): Freshness => storeFreshness({ storePath: disk.storePath, now, roots: [{ dir: disk.root, depth: 1 }] });
  return { disk, write, queue, ingest, check };
}

/**
 * A scratch world: a projects directory with one transcript, a store and (beside it) a state, all under one temporary directory.
 * @param seed the seed the temporary directory is named for
 */
function world(seed: number) {
  const dir = tmpDir(`freshness-healthy-${seed}-`);
  const root = join(dir, "projects");
  mkdirSync(join(root, "-proj"), { recursive: true });
  const transcript = join(root, "-proj", "session.jsonl");
  const storePath = join(dir, "events.ndjson");
  return { root, codexRoot: join(dir, "codex"), transcript, storePath, statePath: stateFileFor(storePath) };
}

/**
 * An old Codex reviewer rollout. The ingest reads the Claude sessions and then the Codex rollouts, so when the store is rebuilt from nothing its end holds these two-day-old turns, more than a mebibyte of them, because the reader looks at a one-mebibyte tail first.
 * The mebibyte is in a few long response ids and not in thousands of short turns: every tick parses every stored line, so the count is what a schedule pays for, and a long string costs little.
 * @param codexRoot the Codex sessions directory
 */
function oldRollout(codexRoot: string) {
  const dir = join(codexRoot, "2026", "10", "02");
  mkdirSync(dir, { recursive: true });
  const base = Date.parse("2026-10-02T00:00:00Z");
  const lines = Array.from({ length: OLD_TURNS }, (_, k) => JSON.stringify({ type: "token_usage_record", timestamp: iso(base + k * 1000), payload: { response_id: `resp_old_${k}_${OLD_ID_TAIL}`, usage: { input_tokens: 2, cached_input_tokens: 0, output_tokens: 50 } } }));
  appendFileSync(join(dir, "rollout-old.jsonl"), `${lines.join("\n")}\n`);
}

for (const seed of SEEDS) {
  test(`seed ${seed}: a healthy schedule read through the real ingest is never STALE at a post-ingest tick`, () => {
    const timetable = schedule(seed);
    const harness = driver(timetable);
    for (let now = FIRST_TICK; now <= timetable.end + TICK; now += TICK) assertFreshAtTick(harness, timetable, now);
  });
}

test("POSITIVE CONTROL: with ingest stopped for fifteen minutes while messages keep arriving, every schedule is STALE at the fifteen-minute mark", () => {
  for (const seed of SEEDS) assertStaleAfterIngestStops(seed, driver(schedule(seed)));
});

/**
 * A stale reading is the alarm that raises an incident, so a false one is an alarm for nothing: a healthy schedule must never read STALE. The check is not made quieter for the generator, and it asserts `stale: false`.
 * @param harness the driver of the schedule
 * @param timetable the schedule being read
 * @param now the tick the check reads at
 */
function assertFreshAtTick(harness: Harness, timetable: Schedule, now: number) {
  if (now === timetable.coldAt) {
    rmSync(harness.disk.statePath, { force: true });
    rmSync(harness.disk.storePath, { force: true });
  }
  harness.write(now);
  harness.ingest(now);
  const reading = harness.check(now);
  assert.equal(reading.stale, false, `seed ${timetable.seed}, tick ${iso(now)}${timetable.coldAt === now ? " (cold start)" : ""}: ${freshnessLine(reading)}`);
}

/**
 * The positive control: a check that could never say STALE would pass every healthy test, so ingest is stopped and the check must read STALE at the fifteen-minute mark. At stop+15m the newest message at least ten minutes old is the one written at stop+4m (or a schedule's message just after it), which is owed a turn and has none. The messages from stop+6m to stop+10m are past the hold-back, so the session is working.
 * @param seed the seed of the schedule
 * @param harness the driver of the schedule
 */
function assertStaleAfterIngestStops(seed: number, harness: Harness) {
  const stop = FIRST_TICK + 3 * TICK;
  harness.write(stop);
  harness.ingest(stop);
  const keepAlive: Line[] = Array.from({ length: 8 }, (_, k) => ({ at: stop + (k + 1) * 2 * MINUTE, text: block(iso(stop + (k + 1) * 2 * MINUTE), `keep_${seed}_${k}`) }));
  harness.queue(keepAlive);
  harness.write(stop + 15 * MINUTE);
  const reading = harness.check(stop + 15 * MINUTE);
  assert.equal(reading.working, true, `seed ${seed}: messages kept arriving, so a session is working at the fifteen-minute mark`);
  assert.equal(reading.stale, true, `seed ${seed}: ingest was stopped for fifteen minutes, and messages written after the stop are owed turns: ${freshnessLine(reading)}`);
  assert.equal(reading.unmet.length, 1, `seed ${seed}: one transcript, so one owed message`);
  assert.ok(reading.unmet[0].at >= stop + 4 * MINUTE && reading.unmet[0].at <= stop + 5 * MINUTE, `seed ${seed}: the owed message is the newest ten minutes old, written after the stop: ${reading.unmet[0].at - stop}ms after it`);
}
