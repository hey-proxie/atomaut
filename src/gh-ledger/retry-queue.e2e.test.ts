/**
 * no-token: gh -- the retry runs against a stub `gh` first on PATH, and the wrapper against a stub `gh-real`; no real `gh` starts and nothing reaches the network or any account's config.
 *
 * (#4898) The gate's retry makes a queued call after the reset and not before, and what happens when it is refused again or fails otherwise.
 * The gate's `gh` takes the account from the directory it was found in. The retry's process is the code host's, while the account, directory, stdin and bound are the retry's, and they reach `gh` as they did through `spawnSync`.
 */

import { readQueue, QUEUED_EXIT, QUEUE_DIR } from "./retry-queue.ts";
import { mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { inOneHour, host, GRAPHQL_REFUSAL, WRAPPER } from "./wrapper-host-fixture.ts";
import { spawnSync } from "node:child_process";
import { ghQueueTick } from "./queue-tick.ts";
import { withEnvironment } from "./retry-queue.test.support.ts";

test("#4898 END TO END: a refused `gh` write is queued by the wrapper, the gate's tick makes it after the reset from its own directory with its stdin, and clears it", () => {
  const reset = inOneHour();
  const rig = host({ reply: GRAPHQL_REFUSAL, status: 1, headers: `X-Ratelimit-Reset: ${reset}\n` });
  const home = join(rig.root, "home");
  const account = join(home, "workers", "gh");
  mkdirSync(account, { recursive: true });
  writeFileSync(join(account, "hosts.yml"), "github.com:\n    user: a11ign-ai-workers\n    oauth_token: not-a-token\n");
  const bin = join(rig.root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), `#!/bin/sh\nA11Y_GH_REAL=${rig.stub} A11Y_GH_READ_CACHE=off A11Y_GH_LEDGER=${join(account, "gh-calls.tsv")} exec sh ${WRAPPER} "$@"\n`);
  chmodSync(join(bin, "gh"), 0o755);

  const first = spawnSync("sh", [WRAPPER, "issue", "comment", "7", "--body-file", "-"], { encoding: "utf8", input: "the comment", cwd: rig.root,
    env: { PATH: process.env.PATH ?? "", A11Y_GH_REAL: rig.stub, GH_CONFIG_DIR: account, HERDR_WORKSPACE_ID: "w9", A11Y_GH_READ_CACHE: "off", A11Y_GH_LEDGER: join(account, "gh-calls.tsv") } });
  assert.equal(first.status, QUEUED_EXIT);
  assert.equal(readQueue(join(account, QUEUE_DIR)).length, 1);
  const before = rig.calls();

  const tickEnvironment = { PATH: `${bin}:${process.env.PATH}`, A11Y_GH_QUEUE_HOME: home };
  withEnvironment(tickEnvironment, () => {
    assert.deepEqual(ghQueueTick({ home, nowMs: (reset + 4) * 1000 }), [], "before the reset: nothing is asked of GitHub");
    assert.equal(rig.calls(), before);

    rig.set({ reply: "", status: 0 });
    const said = ghQueueTick({ home, nowMs: (reset + 6) * 1000 });
    assert.equal(said.length, 1);
    assert.match(said[0], /completed .* \[issue comment\]/);
  });
  const made = rig.calls().slice(before.length);
  assert.match(made, /ARGS<issue><comment><7><--body-file><->/, "the same call");
  assert.match(made, new RegExp(`CWD ${RegExp.escape(rig.root)}`), "from the directory it was made in");
  assert.match(made, /IN the comment/, "with the stdin it was given");
  assert.equal(readQueue(join(account, QUEUE_DIR)).length, 0);
  assert.equal(ghQueueTick({ home, nowMs: (reset + 600) * 1000 }).length, 0, "and it is made once");
});
