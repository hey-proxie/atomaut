// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the instance is this checkout's own `ticket:serve` on a throwaway host (`scripts/loop-load.ts`), with stand-ins for `gh`, `herdr`, `systemctl` and `tailscale` first on PATH
/** HEY-258: the running instance refuses a start whose host file is gone, so the read it gives its pool is the real one. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attemptAsync } from "../../lib/attempt.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { startThrowawayInstance, waitFor } from "../../../scripts/loop-load-program.ts";
import type { Throwaway } from "../../../scripts/loop-load.types.ts";
import { afterMergeChecksPath, saveChecks } from "../after-merge/store.ts";
import type { CheckRecord } from "../after-merge/checks.ts";
import { emptyQueue, queueWriter, saveQueue } from "../queue-store/queue.ts";
import { readQueueAt } from "../queue-store/read.ts";
import { resumeQueue } from "../queue/queue-transitions.ts";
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

/** Take the host file from `instance`, held until then, and wait for the queue saved at `queuePath` to say `refusal`. The instance is stopped however that ends. */
async function refusedOnceHostFileGone(instance: Throwaway, { queuePath, refusal }: RefusedOnceGiven): Promise<void> {
  const done = await attemptAsync(async () => {
    rmSync(join(instance.dir, "host.json"));
    instance.releaseGh();
    await waitFor("the refusal", () => JSON.stringify(readQueueAt(queuePath, 1)).includes(refusal));
  });
  await instance.stop();
  if (!done.ok) throw done.error;
}

test("ticket:serve refuses to start a run once its host file cannot be read", async () => {
  const directory = temporaryDirectory("ticket-serve-host-file-");
  const queuePath = seededState(directory);
  loggedInClaude(directory);
  const instance = await startThrowawayInstance(directory, { gated: true });
  const refusal = `the After-merge check run: not started: ATOMAUT_HOST would name ${join(directory, "host.json")}, which cannot be read`;
  await refusedOnceHostFileGone(instance, { queuePath, refusal });
  assert.doesNotMatch(readFileSync(instance.herdrLog, "utf8"), /workspace create/);
});
