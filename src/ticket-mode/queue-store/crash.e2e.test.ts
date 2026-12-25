/** no-token: none -- the child runs a board over fakes; nothing reaches `gh`, `herdr` or `git` */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { readQueueAt } from "./read.ts";

const CHILD = fileURLToPath(new URL("./crash-child-fixture.ts", import.meta.url));

/** Runs the child in `mode`, sends it `signal` as soon as it says it is there, and answers each run the saved queue holds once it has ended, with its tracker state. */
async function leftBy(mode: "answered" | "waiting", signal: NodeJS.Signals): Promise<[string, string | undefined][]> {
  const directory = temporaryDirectory("queue-store-crash-");
  const child = spawn(process.execPath, [CHILD, directory, mode], { stdio: ["ignore", "pipe", "inherit"] });
  const ended = new Promise((done) => { child.once("exit", done); });
  child.stdout.once("data", () => child.kill(signal));
  await ended;
  return readQueueAt(join(directory, "queue.json"), 1).entries.map(({ ticket, trackerState }) => [ticket.key, trackerState]);
}

test("HEY-274: after a SIGKILL the saved queue holds what was queued, and the reading that waited when a write was answered", async () => {
  assert.deepEqual(await leftBy("answered", "SIGKILL"), [["NBF-1", "completed"], ["NBF-2", undefined]]);
});

test("HEY-274: after a SIGTERM the saved queue holds a reading that waited", async () => {
  assert.deepEqual(await leftBy("waiting", "SIGTERM"), [["NBF-1", "completed"]]);
});

test("HEY-274: after a SIGKILL a reading that waited is lost: so the SIGTERM's was saved by the exit, not before it", async () => {
  assert.deepEqual(await leftBy("waiting", "SIGKILL"), [["NBF-1", undefined]]);
});
