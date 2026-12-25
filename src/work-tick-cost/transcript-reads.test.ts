// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { instanceCacheRead } from "../wake/fyi-delivery-and-limits.ts";
import { LIVE_TRANSCRIPT_HORIZON_MS, liveClaudeTurns } from "../work-gate/row-call-count-orders.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { withTemporaryDirectory } from "./tick-run-fixture.ts";
import type { TranscriptFile, TranscriptTiming } from "./transcript-reads.types.ts";

test("#3566: liveClaudeTurns does not read a transcript no write has touched within the horizon, and reads one that has", () => {
  withTemporaryDirectory("live-turns-", (root) => assertStaleTranscriptIsNotRead(root));
});

function assertStaleTranscriptIsNotRead(root: string): void {
  const now = Date.now();
  mkdirSync(join(root, "project"));
  transcript(join(root, "project"), "recent", { session: "worker-1", ageMs: LIVE_TRANSCRIPT_HORIZON_MS / 2, now });
  transcript(join(root, "project"), "stale", { session: "worker-2", ageMs: LIVE_TRANSCRIPT_HORIZON_MS * 2, now });
  assert.deepEqual(liveClaudeTurns(root, { now }).map((turn) => turn.session), ["worker-1"], "the control: the recent one IS read, so the empty side is not an empty root");
  assert.deepEqual(liveClaudeTurns(root, { now, horizonMs: LIVE_TRANSCRIPT_HORIZON_MS * 3 }).map((turn) => turn.session).toSorted(compareCodeUnits), ["worker-1", "worker-2"], "a wider horizon reads both");
}

/**
 * One line of a transcript: the record as JSON, and its newline.
 * @param record the record written on the line
 */
const line = (record: object) => `${JSON.stringify(record)}\n`;

/**
 * One transcript under `root` whose newest write was `ageMs` ago, holding one billed turn for `session`.
 * @param root the directory the transcript is written in
 * @param name the file's name, without its extension
 * @param given the session and timing of the transcript
 * @param given.session the session the one billed turn is for
 * @param given.ageMs how long before `now` the last write is, in milliseconds
 * @param given.now the time the reading is taken at, in epoch milliseconds
 */
function transcript(root: string, name: string, { session, ageMs, now }: TranscriptTiming) {
  const file = join(root, `${name}.jsonl`);
  writeFileSync(file, line({ type: "user", message: { content: `You are \`${session}\`.` } })
    + line({ timestamp: new Date(now - ageMs).toISOString(), message: { id: `m-${name}`, usage: { input_tokens: 1, output_tokens: 1 } } }));
  utimesSync(file, new Date(now - ageMs), new Date(now - ageMs));
}

/**
 * One transcript line: the wake prompt, or a billed assistant turn with this cache-read figure.
 * @param session the session the wake prompt names
 */
const wakePrompt = (session: string) => JSON.stringify({ type: "user", message: { role: "user", content: `You are \`${session}\`. Do the row.` } });
const billedTurn = (id: string, cacheRead: number) => JSON.stringify({ type: "assistant", timestamp: "2026-10-05T08:00:00Z",
  message: { id, model: "m", usage: { input_tokens: 1, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0, output_tokens: 1 } } });

test("#3566: the newest transcript naming a session answers, and the older ones are never read whole", () => {
  const { root, reader, whole } = transcriptRoot([
    { name: "old.jsonl", lines: [wakePrompt("worker-7"), billedTurn("a", 111)], mtime: 1000 },
    { name: "new.jsonl", lines: [wakePrompt("worker-7"), billedTurn("b", 222)], mtime: 3000 },
    { name: "other.jsonl", lines: [wakePrompt("worker-8"), billedTurn("c", 333)], mtime: 4000 },
    { name: "older.jsonl", lines: [wakePrompt("worker-7"), billedTurn("d", 444)], mtime: 500 },
  ]);
  try {
    assert.equal(instanceCacheRead("worker-7", { root, reader }), 222, "the newest file naming worker-7, not the newest file");
    assert.deepEqual(whole, ["new.jsonl"], "worker-8's file is skipped on its head, and nothing older than the answer is opened");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("#3566 CONTROL: a file whose head names nothing is still read whole, and a session with no transcript is `null`, never zero", () => {
  const transcripts = transcriptRoot([
    { name: "resumed.jsonl", lines: [JSON.stringify({ type: "summary" }), billedTurn("a", 555), wakePrompt("worker-7"), billedTurn("b", 666)], mtime: 2000 },
  ]);
  try {
    assertResumedTranscriptIsReadWhole(transcripts);
  } finally {
    rmSync(transcripts.root, { recursive: true, force: true });
  }
});

function assertResumedTranscriptIsReadWhole(transcripts: ReturnType<typeof transcriptRoot>): void {
  const { root, reader, whole } = transcripts;
  const far = { ...reader, readHead: () => JSON.stringify({ type: "summary" }) };
  assert.equal(instanceCacheRead("worker-7", { root, reader: far }), 666);
  assert.deepEqual(whole, ["resumed.jsonl"]);
  assert.equal(instanceCacheRead("worker-nobody", { root, reader }), null);
}

/**
 * A transcript root whose files are written with the given mtimes (seconds), plus a reader that counts every file it is asked to open.
 * `readHead` returns only the first 64 KiB, so a wake prompt past that is found only by reading the whole file.
 * @param files the transcript files to write, each with its lines and its mtime in seconds
 */
function transcriptRoot(files: TranscriptFile[]) {
  const root = mkdtempSync(join(tmpdir(), "transcripts-"));
  mkdirSync(join(root, "-project"));
  for (const { name, lines, mtime } of files) {
    writeFileSync(join(root, "-project", name), `${lines.join("\n")}\n`);
    utimesSync(join(root, "-project", name), mtime, mtime);
  }
  const whole: string[] = [];
  const heads: string[] = [];
  const reader = {
    readText: (file: string) => { whole.push(file.split("/").pop()!); return readFileSync(file, "utf8"); },
    readHead: (file: string) => { heads.push(file.split("/").pop()!); return readFileSync(file, "utf8").slice(0, 64 * 1024); },
  };
  return { root, reader, whole, heads };
}
