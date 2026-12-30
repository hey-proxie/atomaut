/** HEY-258: the running instance refuses a start whose host file is gone, so the read it gives its pool is the real one. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { QUIET_LOG } from "../../../scripts/loop/loop-load-program.ts";
import { startThrowawayInstance } from "../../../scripts/loop-load-program/instance.ts";
import type { Throwaway } from "../../../scripts/loop-load-program/instance.types.ts";
import { waitFor } from "../../../scripts/loop-load-program/wait.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { CheckRecord } from "../after-merge/checks.ts";
import { afterMergeChecksPath, saveChecks } from "../after-merge/store.ts";
import { haveHostReadsBegun, wasCalled } from "../loop-load/host-reads.test.support.ts";
import { resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue, queueWriter, saveQueue } from "../queue-store/queue.ts";
import { readQueueAt } from "../queue-store/read.ts";
import type { RefusedOnceGiven } from "./server-host-file.e2e.types.ts";

const CHECK: CheckRecord = { id: "NBF-9#1", key: "NBF-9", url: "https://linear.app/x/NBF-9", line: "It works.", owner: null, runner: "agent", evidence: "run it", listedAt: 1, state: "open" };

/** A state folder under `directory` with one check run queued, which needs no tracker and no ticket writer to start. */
function seededState(directory: string): string {
  const stateDirectory = join(directory, "state");
  const queuePath = join(stateDirectory, "tickets", "queue.json");
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  saveChecks(afterMergeChecksPath(stateDirectory), { checks: { [CHECK.id]: CHECK } });
  const queued = queueWriter(resumeQueue(emptyQueue(1)), { id: "w1", request: "check it", mode: "verify", checks: [CHECK.id], placement: "auto", form: {} }, Date.now());
  saveQueue(queuePath, queued);
  return queuePath;
}

/** A `claude` under `directory`, on the instance's PATH, that says it is logged in: without one the board holds every start. */
function loggedInClaude(directory: string): void {
  mkdirSync(join(directory, "stub"), { recursive: true });
  writeFileSync(join(directory, "stub", "claude"), "#!/bin/sh\necho '{\"loggedIn\":true}'\n", { mode: 0o755 });
}

/**
 * Take the host file from `instance` while its first pass is held at the listing of herdr's agents, before anything is started, then let the pass go on to judge the queued start with no host file.
 * Wait for the queue saved at `queuePath` to say `refusal`, and for the host reads of that pass. The instance is stopped however that ends.
 */
async function refusedOnceHostFileGone(instance: Throwaway, { queuePath, refusal }: RefusedOnceGiven): Promise<void> {
  const done = await attemptAsync(async () => {
    await waitFor("the board's pass at herdr's listing", () => wasCalled(instance.dir, "herdr.log", "agent list"));
    rmSync(join(instance.dir, "host.json"));
    instance.releaseGh();
    await waitFor("the refusal", () => JSON.stringify(readQueueAt(queuePath, 1)).includes(refusal));
    await waitFor("that pass's reads of the host", () => haveHostReadsBegun(instance.dir));
  });
  await instance.stop();
  if (!done.ok) throw done.error;
}

test("ticket:serve refuses to start a run once its host file cannot be read", async () => {
  const directory = temporaryDirectory("ticket-serve-host-file-");
  const queuePath = seededState(directory);
  loggedInClaude(directory);
  const instance = await startThrowawayInstance(directory, { gated: true, quiet: true });
  const refusal = `the After-merge check run: not started: ATOMAUT_HOST would name ${join(directory, "host.json")}, which cannot be read`;
  await refusedOnceHostFileGone(instance, { queuePath, refusal });
  assert.doesNotMatch(readFileSync(instance.herdrLog, "utf8"), /workspace create/);
  const stoodIn = new Set(readFileSync(join(directory, QUIET_LOG), "utf8").split("\n").filter(Boolean));
  assert.deepEqual([...stoodIn].toSorted((a, b) => a.localeCompare(b)), ["host pressure", "plugin checks", "serve check"], "the board started no check's child, and read its host as calm");
});
