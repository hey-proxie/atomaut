import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { lastTurnIn, transcriptsOf } from "./seat-transcript.ts";

/** One assistant turn of a transcript, on Sonnet, with message `id` and `cacheRead` tokens read. */
const turn = (id: string, cacheRead: number): string => JSON.stringify({ type: "assistant", message: { id, model: "claude-sonnet-5-5", usage: { input_tokens: 1, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0, output_tokens: 1 } } });

test("the seat's transcripts are where Claude Code keeps them for its folder", () => {
  assert.equal(transcriptsOf("/Users/x/.local/state/atomaut/liaison", "/c"), join("/c", "projects", "-Users-x--local-state-atomaut-liaison"));
});

test("the seat's last turn is read from the newest transcript in its folder: its cache read and its model; none without one", () => {
  const directory = join(temporaryDirectory("liaison-transcripts-"), "projects", "seat");
  assert.equal(lastTurnIn(directory), null, "no folder yet");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "old.jsonl"), `${turn("a", 900_000)}\n`);
  utimesSync(join(directory, "old.jsonl"), new Date(0), new Date(0));
  writeFileSync(join(directory, "new.jsonl"), `${turn("b", 100_000)}\n${turn("c", 125_000)}\n`);
  assert.deepEqual(lastTurnIn(directory), { cacheRead: 125_000, model: "claude-sonnet-5-5" });
});
