/**
 * The claim's issue reads go over REST, because GraphQL reads were refused whenever the GraphQL pool was exhausted, which refused every claim.
 * The argument lists, the JSON and the shape of GitHub's answer are tested in `plugins/github/rows/row-lifecycle/claim-ops.test.ts`; these tests cover the IssueClaim made of a row and the refusal it says when a read failed.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { fetchClaimComments } from "../../row-claim/claim-record-reading.ts";
import { held, refusal,REPO, ROW } from "./row-claim-rest-read.test.support.ts";

afterEach(() => forgetActivation());

test("#1302 (6) the comments are the last 100 bodies, oldest first, as GraphQL's comments(last: 100) gave them", () => {
  const world = held({ comments: Array.from({ length: 150 }, (_, i) => ({ id: i + 1, body: `comment ${i + 1}`, createdAt: "2026-10-04T10:00:00Z" })) });
  const bodies = fetchClaimComments(ROW, { repo: REPO });
  assert.equal(bodies.length, 100);
  assert.equal(bodies[0], "comment 51");
  assert.equal(bodies.at(-1), "comment 150");
  assert.ok(world.calls.includes(`readRestComments ${REPO}#${ROW}`), "one read of the comments");
});

test("#1302 (7) a comments answer that is not a list of pages refuses to guess, and a failed read names what gh said", () => {
  const world = held();
  world.claim.commentsUnreadable.set(ROW, "row-claim: gh's response for issue #1302's comments was not a list of pages -- refusing to guess. Got: {\"comments\":[]}");
  assert.throws(() => fetchClaimComments(ROW, { repo: REPO }), /was not a list of pages -- refusing to guess/);
  world.claim.commentsUnreadable.delete(ROW);
  world.failures.set("readRestComments", refusal("HTTP 403: API rate limit exceeded"));
  assert.throws(() => fetchClaimComments(ROW, { repo: REPO }), /could not read issue #1302's comments .*api-pool-exhausted; gh said: HTTP 403/);
});

test("#1302 (8) CONTROL: a row with no comments reads as none", () => {
  held();
  assert.deepEqual(fetchClaimComments(ROW, { repo: REPO }), []);
});
