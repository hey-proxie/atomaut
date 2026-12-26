// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every child runs `ticket:serve` against a fake herdr on PATH and a key file; nothing reaches GitHub, Linear or the real herdr
/** `ticket:serve` on the two other ways a host is described: one with a primary, and one read from HOME. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { gateLoads, hostFile, loadRecorder, primaryHost, runServe, STACK } from "./serve-ticket-only-host.test.support.ts";

/** One run on a host with primary and no tickets.reviewer, shared by the two tests that are about it: how it ended, and the gate's modules it loaded. */
const primaryRun: { made?: ReturnType<typeof runOnPrimaryHost> } = {};
const primaryHostRun = () => (primaryRun.made ??= runOnPrimaryHost());

async function runOnPrimaryHost() {
  const root = temporaryDirectory("serve-with-primary-");
  const host = await hostFile(root, primaryHost(root));
  const recorder = loadRecorder(root);
  const outcome = await runServe(host, root, { preload: recorder.preload });
  return { outcome, loaded: gateLoads(recorder.loads) };
}

test("ticket:serve on the same entry with a host file that has primary also starts (the positive control)", async () => {
  const { outcome } = await primaryHostRun();
  assert.equal(outcome.started, true, outcome.stderr);
  assert.doesNotMatch(outcome.stderr, STACK);
});

test("ticket:serve on a host with primary and no tickets.reviewer loads none of the gate's modules", async () => {
  const { outcome, loaded } = await primaryHostRun();
  assert.equal(outcome.started, true, outcome.stderr);
  assert.deepEqual(loaded, [], "an instance that starts no reviewer never loads the gate");
});

test("ticket:serve with ATOMAUT_HOST unset reads ~/.atomaut/host.json and starts on it", async () => {
  const home = temporaryDirectory("serve-home-");
  const root = temporaryDirectory("serve-home-state-");
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  const host = await hostFile(root, {});
  writeFileSync(join(home, ".atomaut", "host.json"), readFileSync(host, "utf8"));
  const outcome = await runServe(null, root, { home });
  assert.equal(outcome.started, true, outcome.stderr);
  assert.doesNotMatch(outcome.stderr, STACK);
});
