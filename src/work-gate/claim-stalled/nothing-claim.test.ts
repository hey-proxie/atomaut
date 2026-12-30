/**
 * The claim-stall gate's readings of a claim that names no branch or worktree: evaluated, nudged, and never released by the clock.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { CLAIM_RECORD_MARKER } from "../../claims/claim-labels.ts";
import { claimRecordOf } from "../../claims/claim-record.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { REPO as TRACKER_REPO } from "../../project/project-identity.ts";
import { claimRow } from "../../row-claim/claim-writes/label-claim.ts";
import { ago, BRANCH, claim, claimNothing, iso, released, WORKTREE } from "./claim-stalled-fixture.ts";
import type { ClaimTargets } from "./nothing-claim.types.ts";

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
