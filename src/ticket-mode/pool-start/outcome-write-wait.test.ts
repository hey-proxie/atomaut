/** HEY-512: a run that starts again waits for a write of its own outcome file that is under way, so a late rename cannot put the old outcome back into the cleared folder. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import * as promises from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";

import { poolFixture } from "../pool/pool-fixture.ts";
import { writeSettled } from "../pull-merges/outcome-file.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";

test("HEY-512: a start clears the run's folder only once the write of its outcome file has ended", async () => {
  const made = poolFixture();
  const directory = ticketDirectory(made.settings, "NBF-1");
  const path = join(directory, "outcome.json");
  mkdirSync(directory, { recursive: true });
  writeFileSync(path, JSON.stringify({ kind: "ready-pr" }));
  const gate: PromiseWithResolvers<void> = Promise.withResolvers();
  const rename: typeof promises.rename = async (from, to) => {
    await gate.promise;
    await promises.rename(from, to);
  };
  const writing = writeSettled(path, { merged: [], closed: [] }, { files: { ...promises, rename }, isStillWanted: () => true });
  const tick = made.pool.tick();
  await wait(300);
  assert.equal(made.entry("NBF-1").phase, "starting");
  assert.ok(existsSync(path), "the folder is not cleared while the write is under way");
  gate.resolve();
  await writing;
  await tick;
  assert.equal(made.entry("NBF-1").phase, "running");
  assert.ok(!existsSync(path), "the old outcome is gone");
});
