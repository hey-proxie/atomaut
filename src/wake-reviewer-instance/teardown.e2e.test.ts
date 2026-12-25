// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh`, `git` and `herdr` here is a stub on PATH; nothing imported reaches the real one
/** The one real start of the tick over a finished reviewer instance: the gate and the wake run as the tick's own child programs. The decisions are `teardown.test.ts`'s. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, writeFileSync, chmodSync, existsSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { reviewerPathsFrom } from "../wake/reviewer-tokens-and-checkouts.ts";
import { sparePathsFrom } from "../wake/session-endings.ts";
import { readReviewerRegistry } from "../work-gate/causes/org-health-reviewer-auth.ts";
import { hostFileWithoutStateDir } from "../lib/undeclared-host-fixture.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { STUB_MODE, TICK_ENTRY, writeGitStub } from "./reviewer-instance-fixture.ts";

const T0 = Date.UTC(2026, 8, 24, 12, 0, 0);

test("#2401 THE TICK: a QUIET gate still ends a finished reviewer instance, and never closes the standing pair", () => {
  assertQuietGateEndsInstance(tmpDir("wake-tick-reviewer-"));
});

function assertQuietGateEndsInstance(dir: string) {
  const ledger = join(dir, "wake-ledger");
  const log = join(dir, "herdr-calls");
  writeFileSync(join(dir, "herdr"), "#!/bin/sh\necho \"$*\" >> " + log + "\ncase \"$*\" in\n  *'workspace list') printf '%s' "
    + `'{"result":{"workspaces":[{"label":"reviewer-9001","workspace_id":"wR","agent_status":"idle"},`
    + `{"label":"reviewer","workspace_id":"w7","agent_status":"idle"},`
    + `{"label":"reviewer-2","workspace_id":"wA","agent_status":"idle"}]}}'`
    + " ;;\n  *) : ;;\nesac\n");
  writeFileSync(join(dir, "gh"), "#!/bin/sh\ncase \"$*\" in\n  \"issue list\"*) printf '%s' '[]' ;;\n"
    + "  *'pulls/9001'*) printf '%s' 'closed' ;;\n  *) exit 1 ;;\nesac\n");
  chmodSync(join(dir, "herdr"), STUB_MODE);
  chmodSync(join(dir, "gh"), STUB_MODE);
  writeGitStub(dir);
  const tree = join(dir, "reviews", "reviewer-9001");
  mkdirSync(tree, { recursive: true });
  writeFileSync(reviewerPathsFrom(ledger).registry, JSON.stringify({ "reviewer-9001": { spawnedAt: T0 } }));
  const ran = spawnSync(process.execPath, [TICK_ENTRY, `--ledger=${ledger}`], { encoding: "utf8",
    env: { ...process.env, HOME: dir, ATOMAUT_HOST: hostFileWithoutStateDir(), PATH: `${dir}:${process.env.PATH ?? ""}` } });

  const calls = readFileSync(log, "utf8");
  assert.match(calls, /workspace close wR/, `the tick closed the finished instance; got ${ran.stderr}`);
  assert.doesNotMatch(calls, /workspace close w7|workspace close wA/, "the standing pair stay running");
  assert.match(ran.stderr, /ENDED reviewer-9001: its pull request is no longer open/);
  assert.deepEqual(readReviewerRegistry(reviewerPathsFrom(ledger).registry), {});
  assert.equal(existsSync(tree), false, "and its CHECKOUT was removed with it");
  assert.match(readFileSync(join(dir, "git-calls"), "utf8"), /update-ref -d refs\/review\/pr-9001/, "and its private ref");
  assert.equal(existsSync(sparePathsFrom(ledger).cycles), false, "and no `spare-cycles` line was written");
}
