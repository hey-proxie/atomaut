/**
 * The claim-stall gate's readings of a claim that names no branch or worktree: evaluated, nudged, and never released by the clock.
 */
import { afterEach, test } from "node:test";





import assert from "node:assert/strict";
import { claimRow } from "../../row-claim.ts";





import { CLAIM_RECORD_MARKER } from "../../claims/claim-labels.ts";





import { GONE_CONFIRM_MS } from "../../claim-stall/stall-causes-and-claim-readings.ts";





import { claimRecordOf } from "../../claims/claim-record.ts";





import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";





import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";





import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";





import { REPO as TRACKER_REPO } from "../../project/project-identity.ts";





import { BRANCH, GONE_LISTING, MIN, NOW, N_MIN, WORKTREE, ago, claim, claimNothing, firstTickOf, iso, nudgeDelivered, released, said, tickWith } from "./claim-stalled-fixture.ts";
import type { ClaimTargets, NudgedMemory } from "./nothing-claim.types.ts";







afterEach(() => forgetActivation());

const noGh = (command: string): string => { throw new Error(`a claim reached \`${command}\` through its run: GitHub is the code host's`); };

test("#3407 (1) a nothing-claim round-trips through the REAL writer as a CLAIM with a null branch and worktree; a release is still `null`", () => {
  const record = claimRecordOf([claimNothing(300)]);
  assert.notEqual(record, null);
  assert.deepEqual([record?.branch, record?.worktree, record?.nothing, record?.at, record?.author], [null, null, true, ago(300), "a11ign-ai-workers"]);
  assert.equal(claimRecordOf([claimNothing(300), released(10)]), null, "CONTROL: the release spelling is not a claim, so the two spellings stay distinct");
  assert.equal(claimRecordOf([claim(300)])?.nothing, false, "CONTROL: a claim that names a branch is not a nothing-claim");
});

test("#3407 (1) `claimRow` with no branch and no worktree POSTS the nothing-claim, and a claim naming a branch posts the one it always did", () => {

  const post = (options: ClaimTargets) => {
    const host = createFakeCodeHost();
    host.rowsWorld.repo = TRACKER_REPO;
    const row = fakeRow(host.rowsWorld, 3407, { title: "A row", labels: ["ready"], onBoard: true,
      body: "## Region\n\nNo file declared here.\n\n## Acceptance\n\n```bash\ntrue\n```\n\n## Open-check\n\nTRUE ALREADY\n" });
    host.rowsWorld.rows.set(3407, row);
    substituteCodeHost(host);
    const got = claimRow(3407, "worker-3407", { run: noGh as never, moveStatus: () => ({ moved: true }), instance: { spare: false, rows: [] }, ...options });
    assert.equal(got.claimed, true);
    return row.comments.map((comment) => comment.body).filter((body) => body.includes(CLAIM_RECORD_MARKER));
  };
  const [none] = post({});
  assert.match(none, /claimed by `worker-3407`/);
  assert.match(none, /^Claimed-nothing: .+$/m);
  const recorded = claimRecordOf([{ body: none, createdAt: iso(ago(5)) }]);
  assert.equal(recorded?.nothing, true, "what the writer posts, the reader reads as a nothing-claim");
  const [named] = post({ branch: BRANCH, worktree: WORKTREE });
  assert.doesNotMatch(named, /Claimed-nothing/);
  assert.match(named, new RegExp(`^Claimed-branch: ${BRANCH}$`, "m"));
});

test("#3407 (2) a row whose only record is a RELEASE followed by a nothing-claim is EVALUATED, not skipped -- and the release alone still is", () => {
  const evaluated = tickWith({ commit: null }, [claim(N_MIN * 5), released(N_MIN * 4), claimNothing(N_MIN + 30)]);
  assert.equal(evaluated.log.join("").includes("not evaluated"), false, "nothing is skipped: the nothing-claim is the newest record and is a claim");
  assert.equal(evaluated.orders.length, 1, "and the clock reads it: past the interval, with no move, it is nudged");
  const skipped = tickWith({ commit: null }, [claim(N_MIN * 5), released(N_MIN * 4)]);
  assert.match(skipped.log.join(""), /no claim record names when or where.*not evaluated/, "CONTROL: the release alone is the skip it was");
  assert.deepEqual(tickWith({ commit: null }, [claimNothing(N_MIN - 1)]).orders, [], "CONTROL: inside the interval the same claim is moving, and nothing is sent");
  assert.deepEqual(tickWith({ commit: null }, [claimNothing(N_MIN + 30), said({ minutesAgo: N_MIN - 1 })]).orders, [], "CONTROL: a comment by the claimant is a move for it too");
});

test("#3407 (3) an evaluated nothing-claim past the interval gets the NUDGE and is NEVER released, however long it stays quiet", () => {
  const { memory, comments, first } = firstTickOf(claimNothing);
  assert.equal(first.orders.length, 1);
  assert.equal(first.orders[0].cause, "claim-stalled");
  assert.equal(first.orders[0].release, undefined, "the first reading is the nudge");
  const nudgedAt = (memory["2407"] as NudgedMemory).nudgedAt;
  const delivered = nudgeDelivered(nudgedAt, NOW + 5 * MIN);
  function assertNudgeStaysUnreleased(minutes: number, ledger: string) {
    const later = tickWith({ commit: null }, comments, { memory: { ...memory }, now: NOW + minutes * MIN, ledger });
    assert.deepEqual(later.orders.filter((o) => o.release), [], `no release at +${minutes} minutes (ledger ${ledger === "" ? "empty" : "delivered"})`);
    assert.deepEqual(Object.keys(later.memory), ["2407"], "and the nudge stays remembered, so it is not sent a second time as a fresh first reading");
  }

  for (const [minutes, ledger] of [[5 + N_MIN, delivered], [N_MIN * 10, delivered], [N_MIN * 10, ""]] as [number, string][]) {
    assertNudgeStaysUnreleased(minutes, ledger);
  }
  const branchMemory = tickWith({ commit: null }, [claim(N_MIN * 3)]).memory;
  const branchNudgedAt = (branchMemory["2407"] as NudgedMemory).nudgedAt;
  const branchRelease = tickWith({ commit: null }, [claim(N_MIN * 3)], { memory: { ...branchMemory }, now: NOW + (5 + N_MIN) * MIN,
    ledger: nudgeDelivered(branchNudgedAt, NOW + 5 * MIN) });
  assert.equal(branchRelease.orders[0]?.release?.why, "stalled", "CONTROL: a claim naming a branch releases on exactly this clock");
});

test("#3407 (3) the OTHER releases do not reach a nothing-claim either: a blockedBy edge, and a holder gone from herdr's listing", () => {
  const blocked = tickWith({ commit: null }, [claimNothing(10)], { blockedBy: [99] });
  assert.deepEqual(blocked.orders, [], "(8) holds nothing built is NOT said of a claim whose work is not a commit");
  assert.equal(tickWith({ commit: null }, [claim(10)], { blockedBy: [99] }).orders[0]?.release?.why, "blocked", "CONTROL: a branch claim is released on the same edge");
  const memory: Record<string, unknown> = { "2407": { session: "worker-7", goneSince: NOW - GONE_CONFIRM_MS - MIN } };
  const gone = tickWith({ commit: null }, [claimNothing(10)], { memory: { ...memory }, agents: GONE_LISTING });
  assert.deepEqual(gone.orders.filter((o) => o.release), [], "a gone holder's nothing-claim is not released by the gone clock");
  assert.equal(tickWith({ commit: null }, [claim(10)], { memory: { ...memory }, agents: GONE_LISTING }).orders[0]?.release?.why, "gone",
    "CONTROL: the same listing releases a branch claim");
});
