import { test } from "node:test";
import assert from "node:assert/strict";
import { claudeTurns } from "../../accounts/token-audit.ts";
import { rowCallCountOrders } from "../../work-gate/row-call-count-orders.ts";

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

test("rowCallCountOrders: empty signals emit nothing, and the order addresses product-manager as a judgment", () => {
  assert.deepEqual(rowCallCountOrders([]), []);
  const [order] = rowCallCountOrders([{ row: 501, session: "worker-501", calls: 112 }]);
  assert.equal(order.session, "product-manager");
  assert.equal(order.cause, "row-call-count-signal");
  assert.match(order.prompt, /#501/);
  assert.match(order.prompt, /112/);
  assert.match(order.prompt, /signal, not an automatic split/);
});

test("#2721: the causeKey is keyed on the SET of rows over threshold, never the count", () => {
  const first = rowCallCountOrders([{ row: 501, session: "worker-501", calls: 112 }])[0];
  const climbed = rowCallCountOrders([{ row: 501, session: "worker-501", calls: 130 }])[0];
  const twoRows = rowCallCountOrders([
    { row: 501, session: "worker-501", calls: 112 },
    { row: 502, session: "worker-502", calls: 200 },
  ])[0];
  const rowLeft = rowCallCountOrders([{ row: 502, session: "worker-502", calls: 200 }])[0];
  const reordered = rowCallCountOrders([
    { row: 502, session: "worker-502", calls: 999 },
    { row: 501, session: "worker-501", calls: 1 },
  ])[0];

  assert.equal(first.causeKey, climbed.causeKey,
    "the same row, unchanged, with only its own count climbing, is NOT a new question");
  assert.notEqual(first.causeKey, twoRows.causeKey, "a new row joining the signalled set is a new question");
  assert.notEqual(twoRows.causeKey, rowLeft.causeKey, "row 501 leaving the signalled set is a new question too");
  assert.equal(twoRows.causeKey, reordered.causeKey,
    "the key is the sorted row set -- signal order and count do not move it");
});
