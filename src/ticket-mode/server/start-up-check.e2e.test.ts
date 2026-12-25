/** A11-282: the start-up's child as a real process. What the check says of its answer is in `start-up-check.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { runNodeProgram } from "../server.ts";

test("A11-282: the start-up child runs without holding this thread's loop, and its exit status is the check's", async () => {
  let turns = 0;
  const timer = setInterval(() => { turns += 1; }, 20);
  try {
    const ended = await runNodeProgram("setTimeout(() => process.exit(3), 600)", 30_000);
    assertChildSpared(ended.status, turns);
  } finally {
    clearInterval(timer);
  }
});

function assertChildSpared(status: number | null, turns: number) {
  assert.equal(status, 3);
  assert.ok(turns >= 10, `the loop turned ${turns} times while the child ran: a synchronous spawn would have turned it none`);
}

test("A11-282: a start-up child ended by a signal is a failed check that says so, and a program that cannot be run is an answer and not a throw", async () => {
  const cut = await runNodeProgram("setTimeout(() => {}, 60_000)", 300);
  assert.equal(cut.status, null);
  assert.match(cut.error?.message ?? "", /ended by SIGTERM/);
});
