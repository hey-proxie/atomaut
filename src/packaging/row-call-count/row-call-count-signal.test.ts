import assert from "node:assert/strict";
import { test } from "node:test";

import { claudeTurns } from "../../accounts/token-audit/transcript-turns.ts";

/**
 * A transcript naming `session` (via the wake prompt's own words), one call per given timestamp.
 * @param session the org session the wake prompt names
 * @param timestamps the time of each call, one entry per call
 */
function transcriptOf(session: string, timestamps: string[]) {
  const wake = JSON.stringify({ type: "user", message: { role: "user",
    content: `You are \`${session}\`, an org session in this repository.` } });
  const calls = timestamps.map((ts, i) => callLine(`${session}-${i}`, ts));
  return [wake, ...calls].join("\n");
}

/**
 * One usage line, with a unique `id` so `claudeTurns`'s dedup (`message.id`) counts it once.
 * @param id the message id, unique to this call
 * @param ts the call's timestamp
 */
function callLine(id: string, ts: string) {
  return JSON.stringify({ timestamp: ts, message: { id, model: "m", usage: {
    input_tokens: 1, cache_read_input_tokens: 1, cache_creation_input_tokens: 1, output_tokens: 1,
  } } });
}

/**
 * `n` distinct calls, all at the same instant -- close enough for a case that only counts them.
 * @param n how many calls to make
 * @param ts the instant the calls share
 */
const sameInstant = (n: number, ts = "2026-09-27T10:00:00Z") => Array.from({ length: n }, () => ts);

test("a transcript's calls are read as one turn each, attributed to the session its first order names", () => {
  const turns = claudeTurns(transcriptOf("worker-501", sameInstant(3)));
  assert.deepEqual(turns.map((turn) => turn.session), ["worker-501", "worker-501", "worker-501"]);
});
