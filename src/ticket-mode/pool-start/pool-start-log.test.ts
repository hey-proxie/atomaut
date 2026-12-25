// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the code host and the clock are the pool fixture's fakes; nothing is spawned
import assert from "node:assert/strict";
import { test } from "node:test";
import { compareCodeUnits } from "../../org-health/code-unit-order.ts";
import { kindsOf } from "../board-log/board-log-kinds.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { AwaitedWork, StderrRestore } from "./index.types.ts";

/** Run `act` with the board's log captured, and return the lines it wrote. */
async function captureStderr(act: AwaitedWork): Promise<string[]> {
  const written: string[] = [];
  await runWhileRecording(written, act);
  return written;
}

async function runWhileRecording(written: string[], act: AwaitedWork): Promise<void> {
  const restore = recordStderr(written);
  try {
    await act();
  } finally {
    restore();
  }
}

function recordStderr(written: string[]): StderrRestore {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { written.push(chunk); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

test("a run the board opens is logged once as `start: <key> started in <workspace>`, a line of the start kind", async () => {
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"], max: 2 });
  const written = await captureStderr(() => made.pool.tick());
  const starts = written.filter((line) => line.startsWith("ticket:serve: start: "));
  const lines = ["NBF-1", "NBF-2"].map((key) => `ticket:serve: start: ${key} started in ${made.entry(key).workspace}\n`);
  assert.deepEqual([made.entry("NBF-1").phase, made.entry("NBF-2").phase], ["running", "running"]);
  assert.deepEqual([...starts].toSorted(compareCodeUnits), lines, "one line each, in whichever order the two starts end");
  assert.deepEqual(kindsOf("instance", lines[0].replace(/^ticket:serve: /, "").trimEnd()), ["start"]);
});
