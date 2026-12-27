/**
 * #2999: AN IDLE CLAIMANT THAT DECLARED NO WAIT IS A STALL, AND ITS WAIT IS A FIELD OR IT IS NAMED ONE.
 *
 * Twelve sessions sat idle for hours and each named its wait in a terminal nobody reads. THE CONTROL FOR EVERY "NOT A STALL" ASSERTION IS THE SAME
 * FIXTURE WITH THE ONE FIELD REMOVED: a holder with a reviewer requested is not a stall only because the same holder with none IS one, and each
 * wait kind clears it only because the identical input without that kind stalls.
 * A caller that hands over no `failingChecks` reads its pull request as not red.
 * `idle-claimant.ts` imports neither `red-pr.ts` nor `pr-hold-state.ts`, because each imports back into it and that cycle failed the file under `rstest`, so the caller hands the red answer in.
 * A pending check is a wait only for a holder that declared `waiting-ci`: the declaration is what is read, and the check must still be true.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { idleClaimantReading, idleNudgePrompt, WAIT_FIELDS, IDLE_CLAIMANT_MINUTES, IDLE_CLAIMANT_MS, IDLE_STATUSES, EVIDENCE_LABEL, HOLD_LABEL_PREFIX, redOwnPrs, idleLimitMs } from "../../claims/idle-claimant.ts";
import { HOLD_PREFIX } from "../../pulls/pr-hold-state.ts";
import { brokenChecks } from "../../pulls/red-pr.ts";
import { withRedChecks } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { AWAITING_EVIDENCE_LABEL } from "../../work-gate/causes/pr-reviews.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { AgentRow, FieldsReading, IdleClockReading, ReadingOptions, RedPrOptions } from "./idle-claimant.types.ts";

const MIN = 60_000;
const NOW = Date.parse("2026-10-02T12:00:00Z");
const ago = (minutes: number) => NOW - minutes * MIN;

const STANDING = [{ label: "ceo", status: "done" }, { label: "orchestrator", status: "done" }];
const listing = (status: string, extra: AgentRow[] = []) => [...STANDING, { label: "worker-9", status }, ...extra];

/** A pull request exactly as `readPrs` returns one: green checks, a review required, nothing else. */
const GREEN_PR = { number: 2968, reviewDecision: "REVIEW_REQUIRED", labels: [], checksPending: false };

const reading = (over: ReadingOptions = {}) =>
  idleClaimantReading({ session: "worker-9", waitKinds: over.waitKinds ?? [], prs: (over.prs ?? []) as never },
    { now: NOW, agents: (over.agents === undefined ? listing("idle") : over.agents) as never, idleSince: over.idleSince === undefined ? ago(50) : over.idleSince });

test("#2999 (1) a holder idle 50 min whose PR is green with a reviewer requested is NOT a stall -- and the same holder with NO reviewer IS", () => {
  const withReviewer = reading({ prs: [GREEN_PR], agents: listing("idle", [{ label: "reviewer-2968", status: "working" }]) });
  assert.deepEqual(withReviewer, { kind: "waiting", fields: ["review-requested"] });
  const none = reading({ prs: [GREEN_PR] });
  assert.equal(none.kind, "stall", "GREEN CHECKS ARE NOT A FIELD: the pull request awaits a review nobody was asked for");
  assert.equal((none as IdleClockReading).idleMs, 50 * MIN);
});

test("#3075 a pull request in ANOTHER tracked repository is waiting on ITS reviewer seat (`reviewer-<key>-<n>`), not on `reviewer-<n>` of the home repository", () => {
  const elsewhere = { ...GREEN_PR, number: 38, repoKey: "agent-org" };
  const seated = reading({ prs: [elsewhere], agents: listing("idle", [{ label: "reviewer-agent-org-38", status: "working" }]) });
  assert.deepEqual(seated, { kind: "waiting", fields: ["review-requested"] });
  const wrongSeat = reading({ prs: [elsewhere], agents: listing("idle", [{ label: "reviewer-38", status: "working" }]) });
  assert.equal(wrongSeat.kind, "stall", "a home PR 38's reviewer is nobody's for a pull request in the other repository");
  const home = reading({ prs: [{ ...GREEN_PR, number: 38 }], agents: listing("idle", [{ label: "reviewer-38", status: "working" }]) });
  assert.equal(home.kind, "waiting", "CONTROL: an unkeyed pull request is still read by `reviewer-<n>`");
});

test("#2999 (1) a holder with no PR and a row carrying no field IS a stall, and a `done` holder reads like an `idle` one", () => {
  assert.equal(reading().kind, "stall");
  assert.equal(reading({ agents: listing("done") }).kind, "stall");
  assert.deepEqual([...IDLE_STATUSES].toSorted(compareCodeUnits), ["done", "idle"], "`herdr` says `done` for a finished turn nobody has looked at: 7 of the 15 live panes at the measurement");
});

test("#2999 an idle holder short of N is `watching`, and N itself is the stall (the boundary, both sides)", () => {
  assert.equal(reading({ idleSince: NOW - IDLE_CLAIMANT_MS + 1 }).kind, "watching");
  assert.equal(reading({ idleSince: NOW - IDLE_CLAIMANT_MS }).kind, "stall");
  assert.equal(reading({ idleSince: null }).kind, "watching", "no memory yet: the first idle tick starts the clock, it does not end it");
  assert.equal(IDLE_CLAIMANT_MINUTES, 30);
});

const PR_WITH_REVIEWER = { prs: [GREEN_PR], agents: listing("idle", [{ label: "reviewer-2968", status: "idle" }]) };
const CASE: Record<string, Parameters<typeof reading>[0]> = {
  "blocked-by": { waitKinds: ["blocked-by"] },
  "not-before": { waitKinds: ["not-before"] },
  "answer": { waitKinds: ["answer"] },
  "chairman": { waitKinds: ["chairman"] },
  "fleet-hold": { waitKinds: ["fleet-hold"] },
  "review-requested": PR_WITH_REVIEWER,
  "checks-pending": { prs: [{ ...GREEN_PR, checksPending: true }] },
  "review-approved": { prs: [{ ...GREEN_PR, reviewDecision: "APPROVED" }] },
  "awaiting-evidence": { prs: [{ ...GREEN_PR, labels: [{ name: EVIDENCE_LABEL }] }] },
  "pr-held": { prs: [{ ...GREEN_PR, labels: [{ name: `${HOLD_PREFIX}worker-9` }] }] },
};

test("#2999 (2) the case table covers EXACTLY the exported wait-field set, so a new kind cannot be added without a case", () => {
  assert.deepEqual(Object.keys(CASE).toSorted(compareCodeUnits), Object.keys(WAIT_FIELDS).toSorted(compareCodeUnits));
  assert.ok(Object.keys(WAIT_FIELDS).length >= 5, "the population is not empty, so the loop below runs");
});

for (const kind of Object.keys(WAIT_FIELDS)) {
  test(`#2999 (2) wait kind \`${kind}\` clears the stall, and the same holder without it is one`, () => {
    const withIt = reading(CASE[kind]);
    assert.equal(withIt.kind, "waiting", `${kind} must clear it`);
    assert.ok((withIt as FieldsReading).fields.includes(kind), `and be the one named, got ${JSON.stringify(withIt)}`);
    const without = reading({ agents: listing("idle", [{ label: "reviewer-2968", status: "idle" }]).filter((a) => !a.label.startsWith("reviewer-")) });
    assert.equal(without.kind, "stall", "the control: no field at all stalls");
  });
}

test("#2999 `awaiting-evidence` is the gate's own label, and `blocked` (a claim with no referent) is NOT a wait field", () => {
  assert.equal(EVIDENCE_LABEL, AWAITING_EVIDENCE_LABEL);
  assert.equal(HOLD_LABEL_PREFIX, HOLD_PREFIX, "#3569: the leaf's restatement of the hold prefix cannot drift from `pr-hold-state.ts`'s");
  assert.equal(Object.hasOwn(WAIT_FIELDS, "blocked"), false);
});

test("#2999 (3) a `working` or `blocked` session never trips it, and the same holder `idle` does", () => {
  assert.equal(reading({ agents: listing("idle") }).kind, "stall");
  for (const status of ["working", "blocked", "unknown"]) {
    assert.deepEqual(reading({ agents: listing(status) }), { kind: "not-idle", status }, status);
  }
  assert.deepEqual(reading({ agents: STANDING }), { kind: "not-idle", status: null }, "absent from a complete listing is `goneReading`'s, not a stall");
});

test("#2999 (3) a PARTIAL listing is `unknown`, never a stall (#2465) -- even when it names the holder -- and a refused one is `unknown` too", () => {
  const partial = [{ label: "worker-9", status: "idle" }];
  assert.equal(reading({ agents: partial }).kind, "unknown");
  assert.equal(reading({ agents: [...STANDING.slice(0, 1), { label: "worker-9", status: "idle" }] }).kind, "unknown", "one standing pane is still not the org");
  assert.equal(reading({ agents: null }).kind, "unknown");
  assert.equal(reading({ agents: listing("idle") }).kind, "stall", "the control: the complete listing of the same holder stalls");
});

test("#2999 (4) the nudge names every row-field spelling and the pull-request waits, so `name your wait` never means `write it in the terminal`", () => {
  const text = idleNudgePrompt({ row: 2999, branch: "agent/x-2999", idleMinutes: 50, releaseMinutes: 120, canRelease: true });
  const rowSpellings = Object.values(WAIT_FIELDS).filter((f) => f.on === "row").map((f) => f.spelling);
  assert.ok(rowSpellings.length >= 5);
  for (const spelling of rowSpellings) assert.ok(text.includes(spelling), `the nudge must spell \`${spelling}\``);
  assert.match(text, /NAME WHAT YOU WAIT FOR AS A FIELD, OR CONTINUE/);
  assert.ok(text.includes(EVIDENCE_LABEL));
  assert.ok(text.includes("pr:hold"), "#3569: an event outside the repository is a hold with a condition, and the nudge says so");
  assert.match(text, /RELEASED/, "a holder that can be released is told so");
  assert.doesNotMatch(idleNudgePrompt({ row: 1, branch: null, idleMinutes: 50, releaseMinutes: 120, canRelease: false }), /RELEASED/,
    "and one holding a pull request is not told a threat that will not be carried out");
});

const CHECK = { startedAt: "2026-10-02T11:00:00Z", completedAt: "2026-10-02T11:10:00Z" };
const RED = [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE", ...CHECK }];
const RED_TS = [{ name: "ts", status: "COMPLETED", conclusion: "FAILURE", ...CHECK }, { name: "gate", status: "COMPLETED", conclusion: "FAILURE", ...CHECK }];
const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS", ...CHECK }];
const redPr = ({ rollup = RED, ...over }: RedPrOptions = {}) => ({ number: 2968, reviewDecision: "REVIEW_REQUIRED", labels: [], checksPending: false, statusCheckRollup: rollup, ...over });
test("#743 (1) ONE DECIDER, NO CYCLE: `idle-claimant.ts` imports neither `red-pr.ts` nor `pr-hold-state.ts`, and the red it reads is `brokenChecks`' answer, derived by `claim-stall.ts`", () => {
  const source = readFileSync(new URL("../../claims/idle-claimant.ts", import.meta.url), "utf8");
  const imports = new Set(source.matchAll(/^import\s[^;]*?from\s+"([^"]+)"/gm).map((m) => m[1]));
  for (const reaching of ["./red-pr.ts", "./pr-hold-state.ts"]) assert.ok(!imports.has(reaching), `idle-claimant.ts must not import ${reaching}`);
  const running = [...RED_TS, { name: "docs", status: "IN_PROGRESS", ...CHECK, completedAt: "0001-01-01T00:00:00Z" }];
  const rerun = [...RED_TS, { name: "ts", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-02T11:20:00Z", completedAt: "2026-10-02T11:30:00Z" }];
  const timedOut = [{ name: "lint", status: "COMPLETED", conclusion: "TIMED_OUT", ...CHECK }, { name: "gate", status: "COMPLETED", conclusion: "CANCELLED", ...CHECK }];
  const hold = [{ name: `${HOLD_PREFIX}worker-9` }];
  const prs = [redPr({ rollup: RED }), redPr({ rollup: RED_TS }), redPr({ rollup: GREEN }), redPr({ rollup: running }), redPr({ rollup: rerun }), redPr({ rollup: timedOut }), redPr({ rollup: RED_TS, labels: hold }), redPr({ rollup: RED, labels: [`${HOLD_PREFIX}worker-9`] }), redPr({ rollup: timedOut, labels: hold })];
  const answers = prs.map((pr) => {
    const expected = [...new Set(brokenChecks(pr as never).map((c) => c.name))];
    assert.deepEqual(withRedChecks([pr])[0].failingChecks, expected, `the names red-pr.ts's brokenChecks finds, for ${JSON.stringify(pr.statusCheckRollup.map((c: any) => `${c.name}:${c.conclusion}`))} ${JSON.stringify(pr.labels)}`);
    assert.deepEqual(redOwnPrs(withRedChecks([pr]) as never).flatMap((r) => r.checks), expected);
    return expected.length;
  });
  assert.ok(answers.some((n) => n > 0) && answers.includes(0), "CONTROL: the fixtures are not all one answer");
  assert.deepEqual(redOwnPrs([redPr({ rollup: RED })] as never), []);
  assert.equal(idleLimitMs({ built: true, prs: [redPr({ rollup: RED })] as never }), IDLE_CLAIMANT_MS);
});
