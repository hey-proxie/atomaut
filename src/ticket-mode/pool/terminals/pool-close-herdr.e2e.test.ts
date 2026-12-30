/** The pool's own `herdr` call is what this proves, so it starts a program; the rest of closing is unit tested in `pool-close.test.ts`. */
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { closedNoteAsync } from "../../../herdr-agents/close-workspace.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { programStandIns } from "../fixtures/program-stand-ins.test.support.ts";
import { newPoolContext } from "../pool-context.ts";
import { poolFixture } from "../pool-fixture.ts";

const NEVER_USED = { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] };
/** Puts a herdr on the PATH that refuses every command as busy, and returns the PATH it replaced. */
function stubBusyHerdrOnPath(): string | undefined {
  const stubs = temporaryDirectory("herdr-stub-");
  const stub = join(stubs, "herdr");
  writeFileSync(stub, "#!/bin/sh\necho 'error: workspace_is_busy' >&2\nexit 1\n");
  chmodSync(stub, 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${stubs}:${before}`;
  return before;
}

/** The note a pool's own herdr call leaves for a close that herdr refuses. */
async function refusedCloseNote(): Promise<string> {
  const made = poolFixture();
  const context = newPoolContext(made.store, { settings: made.settings, source: NEVER_USED, codeHost: {} as never, ...programStandIns(), hook: { node: "n", bin: "b" } });
  return closedNoteAsync((arguments_) => context.herdrCall(arguments_, 5000), "w7", context.session);
}

function assertRefusalSaidByReason(note: string): void {
  assert.match(note, /could NOT be closed \(error: workspace_is_busy\)/);
  assert.doesNotMatch(note, /Command failed/);
}

test("A11-282: the pool's own herdr call says herdr's reason for a refused close, not the command line", async () => {
  const before = stubBusyHerdrOnPath();
  try {
    assertRefusalSaidByReason(await refusedCloseNote());
  } finally {
    process.env.PATH = before;
  }
});
