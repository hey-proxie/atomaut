import { test } from "node:test";
import { OUTSIDE, INSIDE, reviewTrustOf } from "../../review/review-trust.ts";
import type { DeclaredIdentities } from "../../review/review-trust.types.ts";
import { CHAIRMAN_LOGINS } from "../../work-gate/vocabulary.ts";
import type { Pr } from "./dependency-bot-follow-up-routing.types.ts";
import assert from "node:assert/strict";

const HEAD = "ab698778cafe0000";
/** The identities the org declares, passed in so the test does not read the host: the chairman and the shared worker account are inside. */
const IDENTITIES: DeclaredIdentities = { exact: [...CHAIRMAN_LOGINS, "a11ign-ai-workers"], pattern: [] };

const SETTLED = (name: string, conclusion = "SUCCESS") => ({
  name, status: "COMPLETED", conclusion, startedAt: "2026-10-13T07:00:00Z", completedAt: "2026-10-13T07:05:00Z",
});
const GREEN = [SETTLED("lint"), SETTLED("typecheck"), SETTLED("test"), SETTLED("gate")];
/** A pull request from an outside fork: `isCrossRepository` true, which is what `reviewTrustOf` reads. */
const OUTSIDE_AUTHOR = { isCrossRepository: true, author: { login: "some-stranger" } };
/** A pull request a declared worker opened, from inside the repository. */
const ORG_AUTHOR = { isCrossRepository: false, author: { login: "a11ign-ai-workers" } };

const prOf = (number: number, over: Pr = {}): Pr => ({
  number, repo: "a11ign/agent-org", repoKey: "agent-org", headRefOid: HEAD, headRefName: `contrib-branch-${number}`, isDraft: false,
  statusCheckRollup: GREEN, updatedAt: "2026-10-13T08:00:00Z", mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED",
  labels: [], closingIssuesReferences: [], comments: [], reviews: [], reviewDecision: "REVIEW_REQUIRED", ...OUTSIDE_AUTHOR, ...over,
});

test("an outside pull request is an outside pull request: the author is not a declared identity", () => {
  assert.equal(reviewTrustOf(prOf(1, OUTSIDE_AUTHOR) as never, IDENTITIES), OUTSIDE);
  assert.equal(reviewTrustOf(prOf(2, ORG_AUTHOR) as never, IDENTITIES), INSIDE);
});
