import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Turn } from "./index.types.ts";
import { roundEndsOf } from "./round-end.ts";
import { batchShare, cutSince, inputOutputOf, readTurns, roundTokens, skippedMark, skippedWarning } from "./round-tokens.ts";
import type { RecordedUsage } from "./round-tokens.types.ts";

const record = (id: string, at: number, { usage, model = "claude-opus-5-5" }: RecordedUsage) =>
  JSON.stringify({ type: "assistant", timestamp: new Date(at).toISOString(), message: { id, model, usage } });

const tokens = (input: number, output: number, cacheRead = 0) => ({ input, output, cacheRead, cacheWrite5m: 0, cacheWrite1h: 0 });

test("a message written once per content block is one turn, read from its last block", () => {
  const file = transcript([
    record("m1", 10, { usage: { input_tokens: 5, output_tokens: 1 } }),
    JSON.stringify({ type: "user", message: { content: "a tool result with \"usage\" in its text" } }),
    record("m1", 20, { usage: { input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 9 } }),
    record("m2", 30, { usage: { input_tokens: 1, output_tokens: 2 }, model: "claude-sonnet-5-5" }),
    "{\"type\":\"assistant\",\"message\":{\"usage\":",
  ]);
  const read = readTurns(file);
  assert.ok("turns" in read);
  assert.deepEqual(read.turns.map(({ id, at, model, tokens: spent }) => [id, at, model, spent.output]), [["m1", 20, "claude-opus-5-5", 9], ["m2", 30, "claude-sonnet-5-5", 2]]);
});

const oneToken = (id: string, at: number) => record(id, at, { usage: { input_tokens: 1, output_tokens: 1 } });
const CUT = "{\"type\":\"assistant\",\"message\":{\"content\":\"cut in the mid";

/** What a first round records of a transcript with the one cut line `cut`. */
const boundOf = (cut: string) => {
  const { skipped } = readOf([oneToken("m1", 10), cut]);
  return skippedMark(cutSince(skipped, undefined));
};

function readOf(lines: readonly string[]) {
  const read = readTurns(transcript(lines));
  assert.ok("turns" in read, "unreadable" in read ? read.unreadable : "");
  return read;
}

function transcript(lines: readonly string[]): string {
  const file = join(temporaryDirectory("round-tokens-"), "s.jsonl");
  writeFileSync(file, lines.join("\n"));
  return file;
}

const reasonOf = (lines: readonly string[]): string => {
  const read = readTurns(transcript(lines));
  return "unreadable" in read ? read.unreadable : "";
};

test("a transcript that is missing is unreadable, never 0", () => {
  const none = readTurns(null);
  assert.match("unreadable" in none ? none.unreadable : "", /no transcript was found/);
  const missing = readTurns("/nowhere/s.jsonl");
  assert.match("unreadable" in missing ? missing.unreadable : "", /is missing/);
});

test("one cut line in the middle is skipped and every other turn is counted", () => {
  const read = readOf([oneToken("m1", 10), CUT, oneToken("m2", 30)]);
  assert.deepEqual(read.turns.map(({ id }) => id), ["m1", "m2"]);
  assert.deepEqual(read.skipped?.map(({ line, at, canHoldUsage }) => [line, at, canHoldUsage]), [[2, 10, true]]);
});

test("a cut last line is skipped and counted", () => {
  const read = readOf([oneToken("m1", 10), CUT]);
  assert.deepEqual(read.turns.map(({ id }) => id), ["m1"]);
  assert.deepEqual(skippedMark(cutSince(read.skipped, undefined)), { skippedLines: 1, lowerBound: true });
});

test("a transcript that is mostly unreadable is refused", () => {
  assert.match(reasonOf([oneToken("m1", 10), CUT, CUT, CUT]), /^3 of the 4 lines of its transcript .* are not JSON, the first at line 2$/);
});

/** `total` lines of which the first `cut` are cut. */
const someCut = (total: number, cut: number): string[] => Array.from({ length: total }, (_, index) => (index < cut ? CUT : oneToken(`m${index}`, 10)));

test("the limit: one cut line never refuses a file with another, a tenth is read, more than a tenth and a file with no readable line are refused", () => {
  assert.equal(reasonOf(someCut(2, 1)), "", "1 of 2");
  assert.equal(reasonOf(someCut(20, 2)), "", "2 of 20");
  assert.match(reasonOf(someCut(20, 3)), /^3 of the 20 lines/);
  assert.match(reasonOf(someCut(1, 1)), /^1 of the 1 lines/);
  assert.match(reasonOf(someCut(2, 2)), /^2 of the 2 lines/);
  assert.equal(reasonOf(["", ""]), "", "a file with no line has none to fail");
});

test("blank lines are not counted toward the limit", () => {
  const good = Array.from({ length: 17 }, (_, index) => oneToken(`m${index}`, 10));
  const blank = Array.from({ length: 20 }, () => "  ");
  assert.match(reasonOf([...good, CUT, CUT, ...blank]), /^2 of the 19 lines/);
});

test("the total is a lower bound only when a cut line could have held usage", () => {
  assert.deepEqual(boundOf(CUT), { skippedLines: 1, lowerBound: true });
  assert.deepEqual(boundOf("{\"parentUuid\":null,\"message\":{\"id\":"), { skippedLines: 1, lowerBound: true }, "a type that cannot be read");
  assert.deepEqual(boundOf("{\"type\":\"api-request-blob\",\"body\":\"cut"), { skippedLines: 1 });
  assert.deepEqual(boundOf(String.raw`{"a \"b":1.5e+3,"ok":true,"none":null,"type":"user","body":"cut`), { skippedLines: 1 }, "plain values before the type are passed over");
  assert.deepEqual(boundOf("{\"message\":{\"type\":\"assistant\"},\"type\":\"user\",\"body\":\"cut"), { skippedLines: 1, lowerBound: true }, "behind a nested object the type is unknown");
  assert.deepEqual(boundOf("{\"type\":\"user\",\"message\":{\"type\":\"assistant\",\"x\":\"cut"), { skippedLines: 1 }, "a nested type is never the line's own");
  assert.deepEqual(boundOf(`{"type":"user","message":"cut{"parentUuid":"p","type":"assistant"}`), { skippedLines: 1, lowerBound: true }, "a record glued onto the cut line may hold usage");
  assert.deepEqual(boundOf(`{"type":"event_msg","x":"cut{"timestamp":"2026-11-10T10:00:00Z"}`), { skippedLines: 1, lowerBound: true }, "a Codex record glued onto it too");
  assert.deepEqual(skippedMark([]), {});
});

test("a skipped line belongs to one round, by the time of the record before it", () => {
  const { skipped } = readOf([CUT, oneToken("m1", 10), CUT, oneToken("m2", 30), oneToken("m3", 40), ...Array.from({ length: 20 }, (_, index) => oneToken(`n${index}`, 50))]);
  assert.deepEqual(cutSince(skipped, undefined).map(({ line }) => line), [1, 3], "the first round takes one with no time too");
  assert.deepEqual(cutSince(skipped, 10).map(({ line }) => line), [], "a later round takes none an earlier one counted");
  assert.deepEqual(cutSince(skipped, 9).map(({ line }) => line), [3]);
});

test("the warning names the ticket, the count, the transcript, the first line and the bound", () => {
  const held = { file: "/t/s.jsonl", line: 7, at: 1, canHoldUsage: true };
  const other = { ...held, canHoldUsage: false };
  assert.equal(skippedWarning("A-1", [held, other]), "A-1: 2 line(s) of the transcript /t/s.jsonl are not JSON and were skipped, the first at line 7; its total is a lower bound level=warn");
  assert.equal(skippedWarning("A-1", [other]), "A-1: 1 line(s) of the transcript /t/s.jsonl are not JSON and were skipped, the first at line 7; none could have held a usage figure level=warn");
  assert.equal(skippedWarning("A-1", []), null);
});

test("a round counts only the turns written after the previous round ended", () => {
  const turns: Turn[] = [
    { id: "m1", at: 10, model: "a", tokens: tokens(1, 1) },
    { id: "m2", at: 20, model: "a", tokens: tokens(2, 2) },
    { id: "m3", at: 30, model: "b", tokens: tokens(4, 4) },
    { id: "m4", at: NaN, model: "a", tokens: tokens(8, 8) },
  ];
  assert.deepEqual(roundTokens(turns, undefined), { a: tokens(11, 11), b: tokens(4, 4) }, "the first round takes every turn, one with no time too");
  assert.deepEqual(roundTokens(turns, 20), { b: tokens(4, 4) }, "a later round takes none an earlier one counted");
  assert.deepEqual(roundTokens(turns, 30), {});
});

test("a batch's shares are whole tokens, the remainder one each to the first tickets, and add up to the run's", () => {
  const run = { a: tokens(10, 7, 101) };
  const shares = [0, 1, 2].map((index) => batchShare(run, index, 3).a);
  assert.deepEqual(shares.map((share) => [share?.input, share?.output, share?.cacheRead]), [[4, 3, 34], [3, 2, 34], [3, 2, 33]]);
  assert.deepEqual(inputOutputOf({ a: tokens(10, 7, 101) }), { input: 111, output: 7 });
});

const cutLineAt = (at: number) => ({ file: "s.jsonl", line: 1, at, canHoldUsage: true });

test("HEY-562: a later round records none of the cut lines written before the previous round ended", () => {
  const watched = { ticket: { key: "A-1" }, model: "opus", effort: "high", repos: [], outcomeRun: { since: 1, rounds: [{ startedAt: 1, endedAt: 20, outcome: "ready-pr", tokens: {} }] } } as unknown as Entry;
  const read = { turns: [], skipped: [cutLineAt(10), cutLineAt(30)] };
  const end = roundEndsOf({ members: [watched], watched, read, outcomeOf: () => "reviewed", now: 40 }).get("A-1");
  assert.equal(end?.outcomeRun.rounds[1]?.skippedLines, 1);
});
