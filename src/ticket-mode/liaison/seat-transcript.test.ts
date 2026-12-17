import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { lastTurnIn, transcriptsOf } from "./seat-transcript.ts";

/** One assistant turn of a transcript, on Sonnet, with message `id` and `cacheRead` tokens read. */
const turn = (id: string, cacheRead: number): string => JSON.stringify({ type: "assistant", message: { id, model: "claude-sonnet-5-5", usage: { input_tokens: 1, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0, output_tokens: 1 } } });

test("the seat's transcripts are where Claude Code keeps them for its folder", () => {
  assert.equal(transcriptsOf("/Users/x/.local/state/agent-org/liaison", "/c"), join("/c", "projects", "-Users-x--local-state-agent-org-liaison"));
});

test("the seat's last turn is read from the newest transcript in its folder: its cache read and its model; none without one", () => {
  const dir = join(tmpDir("liaison-transcripts-"), "projects", "seat");
  assert.equal(lastTurnIn(dir), null, "no folder yet");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "old.jsonl"), `${turn("a", 900_000)}\n`);
  utimesSync(join(dir, "old.jsonl"), new Date(0), new Date(0));
  writeFileSync(join(dir, "new.jsonl"), `${turn("b", 100_000)}\n${turn("c", 125_000)}\n`);
  assert.deepEqual(lastTurnIn(dir), { cacheRead: 125_000, model: "claude-sonnet-5-5" });
});
