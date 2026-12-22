/**
 * Split out of `src/trace/freshness.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, afterEach, test } from "node:test";
import { PUT_OFF_GRACE_MS, putOffFileFor } from "./freshness-run.ts";
import { forgetActivation } from "../plugins/active.ts";

import {
  GH_BIN, GH_CALLS, HOST_FILE, MINUTE, NOW, PROJECT, SCRATCH, putOffRig,
} from "./freshness.test.support.ts";

after(() => rmSync(SCRATCH, { recursive: true, force: true }));

cpSync(fileURLToPath(new URL("../packaging/fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });

writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT },],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));

mkdirSync(GH_BIN);

writeFileSync(join(GH_BIN, "gh"), `#!/bin/sh\necho "$@" >> ${GH_CALLS}\nexit 1\n`, { mode: 0o755 });

afterEach(() => forgetActivation());

test("HEY-249: an ingest put off runs nothing, exits clean and raises no incident for 2 hours, then one that says since when and why", async () => {
  const { sent, events, at } = putOffRig();
  const first = await at(NOW, "put off");
  assert.deepEqual([first.failed, first.said, events], [null, `trace freshness: the ingest is put off since ${new Date(NOW).toISOString()}: waits for memory: the host is full`, []]);
  await at(NOW + PUT_OFF_GRACE_MS - 1, "put off");
  assert.deepEqual([sent.comment, sent.order], [[], []]);
  const late = await at(NOW + PUT_OFF_GRACE_MS, "put off");
  assert.equal(late.failed, null);
  const since = `The ingest has been put off since ${new Date(NOW).toISOString()}: waits for memory: the host is full.`;
  assert.ok(sent.comment.length === 1 && sent.comment[0]!.includes(since), sent.comment[0]);
  assert.ok(sent.order.length === 1 && sent.order[0]!.includes(since), sent.order[0]);
});

test("HEY-249: a run that ingests clears the deferral, gives its lease back, and says when the kernel killed it", async () => {
  const { fakeHome, events, at } = putOffRig();
  await at(NOW, "put off");
  assert.ok(existsSync(putOffFileFor(fakeHome.storePath)));
  assert.equal((await at(NOW + MINUTE, "given")).failed, null);
  assert.equal(existsSync(putOffFileFor(fakeHome.storePath)), false);
  assert.deepEqual(events, ["ingest", "close"]);
  events.length = 0;
  assert.equal((await at(NOW + 2 * MINUTE, "given", "SIGKILL")).failed, "the ingest exited by SIGKILL");
  assert.deepEqual(events, ["ingest", "killed ingest", "close"]);
});
