// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import { closeCheck, emptyChecks } from "../checks.ts";
import { claimPost, closeComment, markUnpostable, releasePost } from "./posting.ts";
import { closed,run } from "./records.test.support.ts";
import { seedChecks } from "./seeding.ts";

test("A11-277: the close is posted from fixed words, the evidence (or the reason) and who closed it", () => {
  const seeded = seedChecks(emptyChecks(), [run("A11-202", ["Chairman session: the board at / is Atomaut."])], { now: 1000 });
  const superseded = closeCheck(seeded, "A11-202#1", { request: { result: "superseded", evidence: "the route this checked was replaced by A11-217's", by: "agent" }, now: 2000 });
  assert.ok(superseded.ok);
  assert.equal(closeComment(superseded.check), [
    "After-merge check superseded: Chairman session: the board at / is Atomaut.", "Reason: the route this checked was replaced by A11-217's", "Closed by a verifier run on the ticket board.",
  ].join("\n"));
  assert.equal(closeComment(closed(seeded, "A11-202#1").checks["A11-202#1"]).split("\n", 2)[1], "Evidence: the board showed it");
});

test("A11-277: a post is claimed only while the close is still to be posted", () => {
  const seeded = seedChecks(emptyChecks(), [run("A11-1", ["Chairman session: a check."])], { now: 1000 });
  assert.equal(claimPost(seeded, "A11-1#1"), seeded, "an open check is not posted");
  const done = closed(seeded, "A11-1#1");
  const claimed = claimPost(done, "A11-1#1");
  assert.equal(claimed.checks["A11-1#1"].posted, true);
  assert.equal(claimPost(claimed, "A11-1#1"), claimed, "a claimed post is not claimed twice");
  assert.equal(releasePost(claimed, "A11-1#1").checks["A11-1#1"].posted, undefined, "a released post is to be posted again");
  assert.equal(markUnpostable(done, "A11-1#1").checks["A11-1#1"].posted, false);
});
