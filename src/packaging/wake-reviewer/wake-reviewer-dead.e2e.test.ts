// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` and `herdr` are stubs on PATH; nothing reaches the real ones
/**
 * One real tick tears down the reviewer that has been absent for all but the last of its ticks: the wiring from `work-tick.ts` to the registry.
 * The ticks before it, and every other shape, are `wake-reviewer-dead.test.ts`'s, in process.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reviewerPathsFrom, REVIEWER_DEAD_AFTER_TICKS } from "../../wake/reviewer-tokens-and-checkouts.ts";
import { SETTLE_TEST_CLOCK_ENV } from "../../wake/fyi-delivery-and-limits.ts";
import { readReviewerRegistry } from "../../work-gate/causes/org-health-reviewer-auth.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";

const STUB_MODE = 0o755;
const TICK_ENTRY = fileURLToPath(new URL("../../work-tick.ts", import.meta.url));
const DEAD = "reviewer-2453";
const LISTED = `{"result":{"workspaces":[{"label":"ceo","workspace_id":"w0","agent_status":"idle"},{"label":"orchestrator","workspace_id":"w1","agent_status":"idle"}]}}`;

function assertLastTickClears(directory: string): void {
  stubs(directory);
  const ledger = join(directory, "wake-ledger");
  const paths = reviewerPathsFrom(ledger);
  const absentTicks = REVIEWER_DEAD_AFTER_TICKS - 1;
  writeFileSync(paths.registry, JSON.stringify({ [DEAD]: { spawnedAt: 1, absentTicks, absentNoted: `seen-${absentTicks}` } }));
  const ran = spawnSync(process.execPath, [TICK_ENTRY, `--ledger=${ledger}`], { encoding: "utf8",
    env: { ...process.env, HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: `${directory}:${process.env.PATH ?? ""}`, [SETTLE_TEST_CLOCK_ENV]: "0" } });
  assert.deepEqual(readReviewerRegistry(paths.registry), {}, `cleared on the last tick; got ${ran.stderr}`);
  assert.match(ran.stderr, /CLEARED reviewer-2453/);
}

function stubs(directory: string): void {
  writeFileSync(join(directory, "gh"), "#!/bin/sh\ncase \"$*\" in\n  \"issue list\"*) printf '%s' '[]' ;;\n  *'pulls/2453'*) printf '%s' 'open' ;;\n  *) exit 1 ;;\nesac\n");
  writeFileSync(join(directory, "herdr"), `#!/bin/sh\ncase "$*" in\n  *'workspace list') printf '%s' '${LISTED}' ;;\n  *) : ;;\nesac\n`);
  for (const name of ["gh", "herdr"]) chmodSync(join(directory, name), STUB_MODE);
}

test("#2465 the real tick on its last absence clears the reviewer and says so", () => {
  const directory = mkdtempSync(join(tmpdir(), "wake-tick-dead-"));
  try {
    assertLastTickClears(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
