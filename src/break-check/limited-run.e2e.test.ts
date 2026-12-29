/** A run whose scope never starts: it is a file of its own because it asks the host for a program, which a unit test may not. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { limitedRun } from "./limited-run.ts";

test("a run that could not start is left alone by a later abort: there is no process to kill", async () => {
  const asked: string[] = [];
  const control = { systemctl: async ([verb]: readonly string[]) => {
    asked.push(verb);
    return "";
  } };
  const board = new AbortController();
  const run = { command: ["true"], cwd: "/no-such-folder", environment: {}, isCaptured: false, memoryBytes: 1000, timeLimitMs: null, signal: board.signal, scope: "a.scope", control };
  await assert.rejects(limitedRun(run), { code: "ENOENT" });
  board.abort();
  assert.deepEqual(asked, []);
});
