import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import type { PoolContext } from "../pool/pool-context.types.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { currentPlansOf } from "./past-plans.ts";

test("HEY-622: each asked ticket's current plan is read, and one with none, or one that cannot be read, is null", async () => {
  const stateDirectory = mkdtempSync(join(tmpdir(), "past-plans-"));
  try {
    await assertPlansRead(stateDirectory);
  } finally {
    rmSync(stateDirectory, { recursive: true, force: true });
  }
});

async function assertPlansRead(stateDirectory: string): Promise<void> {
  const context = { settings: { stateDir: stateDirectory, plan: "-plan-" } } as PoolContext;
  const paths = (key: string) => join(ticketDirectory(context.settings, key), "paths");
  mkdirSync(paths("HEY-1"), { recursive: true });
  writeFileSync(join(paths("HEY-1"), "HEY-1-0001-plan-a.md"), "the plan");
  mkdirSync(ticketDirectory(context.settings, "HEY-3"), { recursive: true });
  writeFileSync(paths("HEY-3"), "a file where the plan folder should be");
  const plans = await currentPlansOf(context, ["HEY-1", "HEY-2", "HEY-3", "HEY-1"]);
  assert.deepEqual([...plans], [["HEY-1", "the plan"], ["HEY-2", null], ["HEY-3", null]]);
}
