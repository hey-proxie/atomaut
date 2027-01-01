/**
 * The check-in burst (HEY-660) with the inspector, on a throwaway board that is not the service's own: both threads are profiled, a hold made during a burst is named, and the inspector is closed again.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { timedRead } from "../../../scripts/loop-load-program/reads.ts";
import type { BurstRun, Form, ProfiledThread } from "./check-in-burst.e2e.types.ts";
import { assertBurstOf, assertRead, assertUninspectedPort, burst } from "./check-in-burst.test.support.ts";

/** Two bursts with no wait between them: the board starts programs for as long as it lives, and more of them on a slower host. */
const INSPECTED: Form = { options: ["--quiet=1", "--settle=0", "--every=0"], ends: String.raw`2 bursts, \d+ calls failed, inspector closed` };

test("a burst profiles the board, names what held it and leaves no inspector open", { skip: process.platform !== "linux" }, async () => {
  await assertBurstOf(assertBurst);
});

/** The `run` against its `board` in its `directory`, and what it must show; its `inspectPort` must be closed after it. */
async function assertBurst(run: BurstRun): Promise<void> {
  const { board, inspectPort } = run;
  const folder = await burst(run, INSPECTED);
  assertProfiled(folder);
  assertRead(folder, /^The board thread was held: .*loop-load-hold.*, during a late call\./);
  await assertUninspectedPort(inspectPort);
  const queue = await timedRead(board.port, "/api/queue");
  assert.equal(queue.status, 200);
}

/** Both threads that serve the board were profiled in the run of `folder`. */
function assertProfiled(folder: string): void {
  const profiled = JSON.parse(readFileSync(join(folder, "profile-1.json"), "utf8")) as ProfiledThread[];
  const threads = profiled.map(({ thread }) => thread);
  assert.deepEqual(["main", "request-thread.ts"].filter((name) => !threads.includes(name)), [], `profiled: ${threads.join(", ")}`);
}
