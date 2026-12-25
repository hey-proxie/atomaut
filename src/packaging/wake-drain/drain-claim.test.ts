// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the tracker here is the fake code host, and nothing imported reaches the real one
/**
 * The claim of a row by a drained role, through `claimRow`. The `row-claim` CLI and the teardown of the fixture repository it runs in are `drain-claim.e2e.test.ts`; nothing here starts a program.
 */
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { FIXTURE_DIR, claimRow, forgetActivation, STANDING } from "./drain-roster-fixture.ts";
import type { ClaimAsOptions, RefusedClaim } from "./drain-claim.types.ts";
import { noGh, readyRow } from "./drain-claim-row.test.support.ts";

const { standInTrackedListing } = await import("../../specs/region-paths.ts");
const { standInRootListing } = await import("../../region-paths/root-file-reading.ts");
/** What `git ls-files` would print in the fixture project, which this file does not make a repository. */
const FIXTURE_TRACKED = "packages/agent-org/src/wake.ts\n";
standInTrackedListing(() => FIXTURE_TRACKED);
standInRootListing(() => "");

after(() => rmSync(FIXTURE_DIR, { recursive: true, force: true }));
afterEach(() => forgetActivation());

const claimAs = (session: string, drained: string[], { alreadyMine = false }: ClaimAsOptions = {}) => {
  readyRow(session, { alreadyMine });
  return claimRow(2324, session, { run: noGh as never, moveStatus: () => ({ moved: true }), drained });
};
test("#2324 (3) ACCEPTANCE: `claimRow` by a drained role is refused, naming the drain, and NOTHING is written", () => {
  const row = readyRow("worker-judge", { alreadyMine: false });
  const got = claimRow(2324, "worker-judge", { run: noGh as never, moveStatus: () => ({ moved: true }), drained: STANDING });
  assert.equal(got.claimed, false);
  assert.match((got as RefusedClaim).reason, /worker-judge is DRAINED/);
  assert.deepEqual([row.labels, row.comments], [["ready"], []], "a refused claim leaves the row exactly as it found it");
});

test("#2324 (3) POSITIVE CONTROLS through `claimRow`: a spare claims, an empty drain claims, and a drained role RESUMING its own row claims", () => {
  assert.equal(claimAs("worker-4", STANDING).claimed, true, "a spare is not drained");
  assert.equal(claimAs("worker-judge", []).claimed, true, "the same drained role once the drain lifted");
  assert.equal(claimAs("worker-judge", STANDING, { alreadyMine: true }).claimed, true,
    "a row the role already holds is not a NEW row: resuming dispatched -> started must keep working");
});
