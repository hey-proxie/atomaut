/**
 * Keep this file apart from `work-gate.test.ts`, which reaches `gh`: the token-less acceptance job refuses that file and would verify nothing here. Every read here is answered by the fake code host's rows.
 * `draftOrder` asks the review question of every green pull request, draft or not, so the label must bind both.
 * A REFUSAL is real whatever the pull request is waiting on, so the label does not hide it.
 * A red build is the author's work whether or not evidence is pending.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JUDGMENT_CAUSES, START_CAUSES } from "../../failures/cause-declaration.ts";
import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { withPatchIds, reviewBlocked, readEvidenceLabelledAt, withEvidenceLabelAges, AWAITING_EVIDENCE_LABEL } from "../../work-gate/causes/pr-reviews.ts";
import { PROFILES } from "../../worker-profile.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { AwaitingSinceRead, DraftOptions, ReviewBlockedCode } from "./work-gate-awaiting-evidence.types.ts";

afterEach(() => forgetActivation());

const RULES = join(HOME_CHECKOUT, ".claude/rules/org-routing-and-timers.md");

const GREEN = [{ name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }];
const HEAD = "abc12345deadbeefcafe000011112222";
const HOUR = 3_600_000;
const NOW = Date.parse("2026-09-25T12:00:00Z");
const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString();

/**
 * A draft; `labelled` puts the label on it.
 * @param prNumber the pull request number
 * @param rollup the status checks the pull request carries
 * @param options the label and the comments to put on it
 * @param options.labelled puts the label on it
 * @param options.comments the comments it carries
 */
function draft(prNumber: number, rollup: unknown[], options: DraftOptions = {}) {
  return { number: prNumber, isDraft: true, headRefOid: HEAD, statusCheckRollup: rollup, isCrossRepository: false,
    author: { login: "worker-judge" }, comments: options.comments ?? [],
    labels: options.labelled ? [{ name: AWAITING_EVIDENCE_LABEL }] : [] };
}

const reviewBlockedCodes = (prs: unknown[]) => reviewBlocked(prs, ["gate"]).map((b: ReviewBlockedCode) => `${b.number}:${b.code}`);

test("#2416: a labelled pull request costs no patch read; an unlabelled one still does", () => {
  const host = createFakeCodeHost();
  host.rowsWorld.gate.diffs.set(`main...${HEAD}`, "");
  substituteCodeHost(host);
  const compares = () => host.rowsWorld.calls.filter((call) => call.startsWith("compareDiffOf "));
  withPatchIds([draft(1, GREEN, { labelled: true })]);
  assert.equal(compares().length, 0, "the patch is read to key a verdict order that will never be made");
  withPatchIds([draft(2, GREEN)]);
  assert.deepEqual(compares(), [`compareDiffOf main...${HEAD}`], "the control: the same draft unlabelled pays its one call, the compare of the head against main");
});

/**
 * A green, unheld, ready pull request GitHub's review requirement is holding.
 * @param prNumber the pull request number
 * @param labelNames the names of the labels it carries
 * @param decision the review decision GitHub reports for it
 */
function readyAwaitingReview(prNumber: number, labelNames: string[], decision = "REVIEW_REQUIRED") {
  return { number: prNumber, isDraft: false, headRefOid: HEAD, reviewDecision: decision, isCrossRepository: false,
    statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }],
    author: { login: "a11ign-ai-workers" }, comments: [], labels: labelNames.map((name) => ({ name })) };
}

test("#2416: `pr-review-blocked` does not send product-manager to prompt a reviewer for a labelled PR", () => {
  assert.deepEqual(reviewBlockedCodes([readyAwaitingReview(20, [])]), [], "unlabelled is no longer reported either: its reviewer is started by `draft-awaiting-verdict`");
  assert.deepEqual(reviewBlockedCodes([readyAwaitingReview(23, [], "CHANGES_REQUESTED")]), ["23:REFUSED"], "the control: an unlabelled refusal is reported");
  assert.deepEqual(reviewBlockedCodes([readyAwaitingReview(21, [AWAITING_EVIDENCE_LABEL])]), []);
  assert.deepEqual(reviewBlockedCodes([readyAwaitingReview(22, [AWAITING_EVIDENCE_LABEL], "CHANGES_REQUESTED")]), ["22:REFUSED"]);
});

test("#2416: the cause is classified FINISH and JUDGMENT, and has a worker profile", () => {
  assert.ok(!START_CAUSES.includes("awaiting-evidence-stale"), "it takes on no new work, so a drain does not withhold it");
  assert.ok(JUDGMENT_CAUSES.includes("awaiting-evidence-stale"), "its answer is durable, so the expiry does not re-ask it");
  assert.ok("awaiting-evidence-stale" in PROFILES, "`profileFor` refuses a cause with no profile");
});

test("#2416: the label's age is read from the LAST `labeled` event, and only when some open PR carries the label", () => {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  for (const number of [55, 3]) world.gate.events.set(number, [ago(200), ago(50)].map((at) => ({ event: "labeled" as const, label: AWAITING_EVIDENCE_LABEL, actor: "someone", at })));
  world.gate.events.set(56, [{ event: "labeled", label: "another-label", actor: "someone", at: ago(10) }]);
  substituteCodeHost(host);
  const asked = () => world.calls.filter((call) => call.startsWith("labeledEventTimesOf "));

  assert.equal(readEvidenceLabelledAt(55), ago(50), "a label removed and re-applied is a new wait");
  assert.deepEqual(asked(), ["labeledEventTimesOf #55"], "the read is of that pull request's own events");
  assert.equal(readEvidenceLabelledAt(56), null, "and narrowed to the label's own events: another label's is not a wait");

  world.calls.length = 0;
  const unlabelled = [draft(1, GREEN), draft(2, GREEN)];
  assert.deepEqual(withEvidenceLabelAges(unlabelled), unlabelled);
  assert.equal(asked().length, 0, "a queue where nothing carries the label pays NO call");

  const withOne = withEvidenceLabelAges([...unlabelled, draft(3, GREEN, { labelled: true })]);
  assert.equal(asked().length, 1, "the control: one labelled pull request pays exactly one call");
  assert.equal((withOne[2] as AwaitingSinceRead).awaitingSince, ago(50));
  assert.equal((withOne[0] as AwaitingSinceRead).awaitingSince, undefined);
  assert.ok(GH_READS.conditionalOnAwaitingEvidenceLabel, "the conditional read is counted in GH_READS");
});

test("#2416 done-when 2: the rules sentence says the author's prompt does not apply to a labelled PR", () => {
  const rules = readFileSync(RULES, "utf8").replaceAll(/\s+/g, " ");
  const at = rules.indexOf("PR n's reviewer is `reviewer-<n>`");
  assert.ok(at !== -1, "the sentence about the per-PR reviewer is still there");
  const bullet = rules.slice(at, rules.indexOf("- **ONE CALL IS ENOUGH"));
  assert.match(bullet, /The author re-prompts a live one after a push/, "the sentence the label amends still exists");
  assert.match(bullet, /Neither does for `awaiting-evidence` PRs/);
});
