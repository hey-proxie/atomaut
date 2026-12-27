import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { readClaimedRowComments } from "../../work-gate/reads.ts";
import type { ByLabelRead, TrackerRun } from "./work-gate-claim-stall-other-tracker.types.ts";
import { STALL_INTERVAL_MS } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { STOPPED_CLAIMANT_MINUTES } from "../../claims/idle-claimant.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";

afterEach(() => forgetActivation());

const MIN = 60_000;
const stoppedMinutes = STOPPED_CLAIMANT_MINUTES;
test("the figure: an idle holder with no PR is nudged at 10 minutes, and the 120-minute interval is the no-progress clock's, not this one's", () => {
  assert.equal(stoppedMinutes, 10);
  assert.equal(STALL_INTERVAL_MS, 120 * MIN);
});

/**
 * The fake code host in place, its world holding the claimed row 476 (with `comments` comments). The by-label read and the newest-comments read note what they were asked (the tracker's repository for the newest comments; the
 * label and state for the list), and the by-label read makes ONE call to the `run` it is handed, as the executor does, so the repository the caller AIMED it at is seen: `aimedAt` is the repository of each such call.
 * @param comments how many comments the claimed row carries
 */
function claimedRowHost(comments = 0) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  const bodies = Array.from({ length: comments }, (_, i) => ({ id: world.nextCommentId++, body: `comment ${i}`, createdAt: "2026-10-10T00:00:00Z" }));
  world.rows.set(476, fakeRow(world, 476, { labels: ["in-progress", "session:worker-agent-org-476", "started"], comments: bodies }));
  const lists: ByLabelRead[] = [];
  const newestFor: string[] = [];
  const aimedAt: (string | undefined)[] = [];
  const list = host.rows!.readRowsByLabel;
  host.rows!.readRowsByLabel = (request) => {
    lists.push({ label: request.label, state: request.state });
    (request.run as TrackerRun)(["fake-rows-by-label"]);
    return list(request);
  };
  const newest = host.rows!.newestCommentsOf;
  host.rows!.newestCommentsOf = (request) => { newestFor.push(request.repo); return newest(request); };
  substituteCodeHost(host);
  const run: TrackerRun = (arguments_, repository) => { aimedAt.push(repository); void arguments_; return "[]"; };
  return { world, lists, newestFor, aimedAt, run };
}

test("the capped re-read of a second tracker's comments names THAT repository (twin: the home one by default)", () => {
  const { run, world, newestFor } = claimedRowHost(101);
  const rows = readClaimedRowComments(run, "a11ign/agent-org");
  assert.equal(rows?.[0].comments[0].id, world.rows.get(476)!.comments[1].id, "the newest page replaced the capped one (the first comment is not in it)");
  assert.equal(rows?.[0].comments.length, 100);
  assert.deepEqual(newestFor, ["a11ign/agent-org"]);
  readClaimedRowComments(run, "a11ign/a11ign");
  assert.deepEqual(newestFor, ["a11ign/agent-org", "a11ign/a11ign"], "twin: aimed at the home tracker it asks the home repository");
});
