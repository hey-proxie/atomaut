/** The listener asks for what is queued to be delivered every minute, and stops asking when it ends. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { rs } from "@rstest/core";

import { retryQueuedEveryMinute } from "../listen-program.ts";

const MINUTE = 60_000;

beforeEach(() => { rs.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }); });
afterEach(() => { rs.useRealTimers(); });

test("the queue is tried again every minute until the listener ends", () => {
  let tries = 0;
  const ending = new AbortController();
  retryQueuedEveryMinute({ deliverQueued: async () => { tries += 1; } }, { until: ending.signal, log: () => {} });
  assert.equal(tries, 0);
  rs.advanceTimersByTime(3 * MINUTE);
  assert.equal(tries, 3);
  ending.abort();
  rs.advanceTimersByTime(3 * MINUTE);
  assert.equal(tries, 3);
});

test("a try that fails is said, and the next minute tries again", async () => {
  const lines: string[] = [];
  const ending = new AbortController();
  retryQueuedEveryMinute({ deliverQueued: async () => { throw new Error("no host file"); } }, { until: ending.signal, log: (line) => { lines.push(line); } });
  rs.advanceTimersByTime(2 * MINUTE);
  await new Promise((resolve) => { setImmediate(resolve); });
  ending.abort();
  assert.equal(lines.length, 2);
  assert.match(lines[0], /the queue could not be tried again: .*no host file/);
});
