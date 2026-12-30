/**
 * HEY-518: a started throwaway board sweeps temporary folders of its own, not the host's. It has one temp base and one legacy root, so sweeping these means it does not sweep the host's.
 * Never run this file outside a sandbox against code that lacks the fix: such a board sweeps the real `/tmp` and the real run folders.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { memoryBaseIn } from "../../../scripts/loop/loop-load-stand-ins.ts";
import { startThrowawayInstance } from "../../../scripts/loop-load-program/instance.ts";
import type { Stopper } from "../../../scripts/loop-load-program/instance.types.ts";
import { waitFor } from "../../../scripts/loop-load-program/wait.ts";
import type { Condition } from "../../../scripts/loop-load-program/wait.types.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { haveHostReadsBegun } from "./host-reads.test.support.ts";

const IDLE_MS = 72 * 60 * 60_000;

/** A folder made at `path` with a file in it, both last modified `IDLE_MS` ago. */
function endedFolder(path: string): string {
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "inner"), "");
  const at = new Date(Date.now() - IDLE_MS);
  for (const each of [join(path, "inner"), path]) utimesSync(each, at, at);
  return path;
}

/** Waits until `isSettled` says the board has done what the test reads, then calls `stop`, which it also does when the wait fails. */
async function stopOnceSettled(isSettled: Condition, stop: Stopper): Promise<void> {
  try {
    await waitFor("the sweep of the throwaway's own folders, and the reads of the host its pass starts", isSettled);
  } finally {
    await stop();
  }
}

/** The legacy sweep takes nothing where `/proc` cannot say what is open, as on macOS. */
const skip = existsSync("/proc") ? false : "the legacy sweep needs /proc";

test("HEY-518: a started throwaway board sweeps its own temp base and legacy root, and its stop leaves no memory base", { skip }, async () => {
  const directory = temporaryDirectory("loop-load-temporary-");
  const run = endedFolder(join(directory, "private-tmp", "run-t-NBF-1"));
  const legacy = endedFolder(join(directory, "legacy-tmp", "ended"));
  const { env, stop } = await startThrowawayInstance(directory, { quiet: true });
  await stopOnceSettled(() => !existsSync(run) && !existsSync(legacy) && haveHostReadsBegun(directory), stop);
  assert.equal(existsSync(memoryBaseIn(env)), false);
});
