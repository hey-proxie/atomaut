// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure: `pipelineCodeownerReviewMissing` over in-memory pull requests and `comparablePrFiles`'s output; nothing reaches `gh`, `git` or the network
import { test } from "node:test";
import assert from "node:assert/strict";
import { comparablePrFiles } from "../../work-gate/vocabulary.ts";
import { pipelineCodeownerReviewMissing } from "../../work-gate/causes/pr-reviews.ts";
import type { Pr, SiblingRepository } from "./work-gate-codeowner-review-repos.types.ts";

const WORKFLOW = ".github/workflows/release-per-merge.yml";
const DEPENDENCY_BUMP = "packages/lab/package.json";

/**
 * A pull request as the gate reads it; a sibling repository's carries `repo` and `repoKey`, the tracker's carries neither.
 * @param number the pull request's number
 * @param files the paths it changes
 * @param sibling the other repository's name and key, when it is not the tracker's
 * @param sibling.repo the repository's full name
 * @param sibling.repoKey the short key the gate files it under
 */
const pr = (number: number, files: string[], sibling?: SiblingRepository): Pr => ({
  number, files: files.map((path) => ({ path })), changedFiles: files.length,
  author: { login: "a11ign-ai-workers" }, reviews: [], ...sibling,
});

const TOOLCHAIN = { repo: "a11ign/toolchain", repoKey: "toolchain" };
const LAB = { repo: "a11ign/lab", repoKey: "lab" };

/**
 * The pull requests the cause names.
 * @param prs the pull requests to check
 */
const named = (prs: Pr[]) => pipelineCodeownerReviewMissing(prs, comparablePrFiles(prs));

test("#3720 retired: a sibling's workflow PR is NOT named", () => {
  assert.deepEqual(named([pr(3, [WORKFLOW], TOOLCHAIN)]), []);
});

test("#3720 retired: two repositories sharing a number name nothing, whichever order they arrive in", () => {
  const workflow = pr(3, [WORKFLOW], TOOLCHAIN), bump = pr(3, [DEPENDENCY_BUMP], LAB);
  assert.deepEqual(named([workflow, bump]), []);
  assert.deepEqual(named([bump, workflow]), []);
});

test("#3720 retired: a tracker PR and a sibling's PR with its number name nothing, in both directions", () => {
  const tracker = pr(3, [WORKFLOW]), sibling = pr(3, [DEPENDENCY_BUMP], LAB);
  assert.deepEqual(named([tracker, sibling]), []);
  assert.deepEqual(named([sibling, tracker]), []);
  const trackerBump = pr(3, [DEPENDENCY_BUMP]), siblingWorkflow = pr(3, [WORKFLOW], TOOLCHAIN);
  assert.deepEqual(named([trackerBump, siblingWorkflow]), []);
  assert.deepEqual(named([siblingWorkflow, trackerBump]), []);
});

test("#3720 retired: two repositories that BOTH touch an owned path under one number name nothing", () => {
  assert.deepEqual(named([pr(3, [WORKFLOW], TOOLCHAIN), pr(3, [WORKFLOW], LAB)]), []);
});

const OWNER = "a11ign-ai-leads", HEAD = "9f3c1a7", OLD_HEAD = "41be0d2";

/**
 * A review as `gh pr list --json reviews` carries it: the author, the state, and the sha it was posted against.
 * @param state the review state, such as APPROVED
 * @param oid the commit sha the review was posted against
 * @param login the reviewer's login, OWNER by default
 */
const review = (state: string, oid: string, login = OWNER) => ({ author: { login }, state, commit: { oid } });

/**
 * A workflow pull request at `HEAD` carrying the given reviews.
 * @param reviews the reviews it carries
 */
const reviewed = (...reviews: unknown[]): Pr => ({ ...pr(46, [WORKFLOW]), headRefOid: HEAD, reviews });

const namedReviewed = (...reviews: unknown[]) => named([reviewed(...reviews)]);
const noCommit = (state: string) => ({ author: { login: OWNER }, state });

test("#483 retired: a pull request with NO review, or one reviewed only by someone else, is NOT named", () => {
  assert.deepEqual(namedReviewed(), []);
  assert.deepEqual(namedReviewed(review("APPROVED", HEAD, "a11ign-ai-workers"), review("CHANGES_REQUESTED", HEAD, "somebody-else")), []);
});

test("#483 retired: a CHANGES_REQUESTED on headRefOid, an APPROVED on any head, and a COMMENTED or DISMISSED review are NOT named", () => {
  assert.deepEqual(namedReviewed(review("CHANGES_REQUESTED", HEAD)), []);
  assert.deepEqual(namedReviewed(review("APPROVED", HEAD)), []);
  assert.deepEqual(namedReviewed(review("APPROVED", OLD_HEAD)), []);
  assert.deepEqual(namedReviewed(review("CHANGES_REQUESTED", OLD_HEAD), review("CHANGES_REQUESTED", HEAD)), []);
  assert.deepEqual(namedReviewed(review("COMMENTED", HEAD)), []);
  assert.deepEqual(namedReviewed(review("DISMISSED", HEAD)), []);
});

test("#483 retired: a review with no commit, or a pull request with no headRefOid, is NOT named", () => {
  const changedWithoutSha = { ...review("CHANGES_REQUESTED", ""), commit: {} };
  const changed = review("CHANGES_REQUESTED", HEAD);
  assert.deepEqual(namedReviewed(noCommit("CHANGES_REQUESTED")), []);
  assert.deepEqual(named([{ ...reviewed(changedWithoutSha), headRefOid: undefined }]), []);
  assert.deepEqual(named([{ ...reviewed(changed), headRefOid: undefined }]), []);
  assert.deepEqual(namedReviewed(noCommit("APPROVED")), []);
});

test("#483 retired: a pull request the owner authored is NOT named, with or without a review", () => {
  const own = { ...reviewed(), author: { login: OWNER } };
  assert.deepEqual(named([own]), []);
  assert.deepEqual(named([{ ...own, reviews: [review("CHANGES_REQUESTED", HEAD)] }]), []);
});
