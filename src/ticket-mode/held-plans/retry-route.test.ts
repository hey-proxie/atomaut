/** HEY-589: the answer of the board's retry route says which path a held plan took, and says nothing on an ordinary retry. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { board, queueFinished } from "../server/board-fixture.ts";
import type { Retried } from "./held-plans.types.ts";
import type { RetryAnswer } from "./retry-route.test.types.ts";

/** The answer of the retry route on a board whose pool's retry answers `retried`. */
async function retryAnswer(retried: Retried | undefined) {
  const served = board({ extra: { pool: { tick: async () => {}, retry: async () => retried } as never } });
  await queueFinished(served, { kind: "no-outcome" });
  return served.api("POST", "/api/queue/NBF-1/retry", { body: {} });
}

testEach("HEY-589: the retry route answers the queue with the path", [
  { name: "attached" },
  { name: "amended" },
] as const, async ({ name: path }) => {
  const [status, body] = await retryAnswer({ path, why: "because" });
  const answer = body as RetryAnswer;
  assert.deepEqual([status, answer.retried, answer.entries?.length], [200, { path, why: "because" }, 1]);
});

test("HEY-589: an ordinary retry's answer has no `retried`", async () => {
  const [status, body] = await retryAnswer(undefined);
  assert.deepEqual([status, "retried" in (body as object)], [200, false]);
});
