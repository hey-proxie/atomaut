import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { instanceCacheRead } from "../ticket-mode/seat-prompt/context-window.ts";
import type { TranscriptFile } from "./transcript-reads.types.ts";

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
    readText: (file: string) => { whole.push(present(file.split("/").pop(), "the base name of the transcript file")); return readFileSync(file, "utf8"); },
    readHead: (file: string) => { heads.push(present(file.split("/").pop(), "the base name of the transcript file")); return readFileSync(file, "utf8").slice(0, 64 * 1024); },
  };
  return { root, reader, whole, heads };
}
