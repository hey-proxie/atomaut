// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: #2999 -- nothing here runs `gh`, `git` or `herdr`; the listing, the host and the memory are literal objects handed to the pure readers.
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
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WORKER_STATE_DIR, writeDeclaration, type Declaration } from "../../agents/worker-state.ts";
import {
  idleClaimantReading, idleNudgePrompt, WAIT_FIELDS, IDLE_CLAIMANT_MINUTES, IDLE_CLAIMANT_MS, IDLE_STATUSES, EVIDENCE_LABEL, HOLD_LABEL_PREFIX,
  redOwnPrs, redCheckNudgePrompt, idleLimitMs, stoppedNudgePrompt, MAX_UNANSWERED_NUDGES, STOPPED_CLAIMANT_MS,
} from "../../claims/idle-claimant.ts";
import { HOLD_PREFIX } from "../../pulls/pr-hold-state.ts";
import { brokenChecks } from "../../pulls/red-pr.ts";
import { claimReading, claimFactsFrom, withRedChecks } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { claimStalledOrders, nextStallState, nudgeKey, stalledNudgeEvents } from "../../claims/claim-stall.ts";
import { claimRecordComment } from "../../row-claim.ts";
import { AWAITING_EVIDENCE_LABEL } from "../../work-gate/causes/pr-reviews.ts";
import { claimStallTick } from "../../work-gate/claim-stall-tick.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { AgentRow, BuiltFacts, FieldsReading, GateTickOrder, HeldReading, IdleClockReading, IdleMark, NudgeReading, ReadingOptions, ReleaseOrder, ReleaseReading, ReleaseReason, ReleasableOrder, RedPrOptions, TimedNudgeReading } from "./idle-claimant.types.ts";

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
  assert.equal(idleClaimantReading({ session: "worker-9", waitKinds: [], prs: [] }, { now: NOW, agents: listing("idle"), idleSince: null }).kind, "watching", "no memory yet: the first idle tick starts the clock, it does not end it");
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

const facts = (over: object = {}) => ({ row: 2999, session: "worker-9", claimedAt: ago(60), branch: "agent/x-2999", worktree: null,
  comment: null, commit: () => null, push: () => null, file: () => null, work: () => ({ state: "none", dirty: 0, unpushed: 0 }),
  openPrs: 0, mergedPr: null, waiting: null, blockedBy: [], ownPrs: [], ...over }) as unknown as Parameters<typeof claimReading>[0];
const context = (over: object = {}) => ({ now: NOW, restartAt: null, nudge: null, agents: listing("idle"), goneSince: null, idleSince: ago(50), ...over }) as
  Parameters<typeof claimReading>[1];
/**
 * The idle reading of a holder's facts, in the context `over` changes.
 * @param holder the holder's facts
 * @param over the context fields that differ from the default
 */
const readFor = (holder: Parameters<typeof claimReading>[0], over: object = {}) => claimReading(holder, context(over));
/** A remembered nudge: delivered `deliveredMinutes` ago (`null`: never delivered) and sent `nudgedMinutes` ago. */
const nudgeAgo = (deliveredMinutes: number | null, nudgedMinutes = 130) => ({ nudgedAt: ago(nudgedMinutes), deliveredAt: deliveredMinutes === null ? null : ago(deliveredMinutes), idle: true });

test("#2999 (agent-org#805) a holder with an open PR is `pr-owned` for the clock and for the overlay, reviewer or not; with no PR it is the nudge", () => {
  const pr = { number: 2968, reviewDecision: "REVIEW_REQUIRED", labels: [], checksPending: false };
  const nudged = claimReading(facts({ openPrs: 1, ownPrs: [pr] }), context());
  assert.deepEqual(nudged, { kind: "pr-owned" }, "agent-org#805: an open pull request of the holder's is never a nudge, with or without a reviewer");
  assert.equal(claimReading(facts({ openPrs: 0 }), context()).kind, "nudge", "CONTROL: with NO open pull request the same holder is nudged");
  const reviewed = claimReading(facts({ openPrs: 1, ownPrs: [pr] }), context({ agents: listing("idle", [{ label: "reviewer-2968", status: "working" }]) }));
  assert.deepEqual(reviewed, { kind: "pr-owned" }, "the control: the same holder with a reviewer asked for is left alone");
});

test("#2999 an idle holder short of N is remembered (`idle-watch`), and a `working` one is not", () => {
  const first = claimReading(facts(), context({ idleSince: null }));
  assert.deepEqual(first, { kind: "idle-watch", since: NOW });
  const state = nextStallState({}, [{ facts: facts(), reading: first }] as never, NOW);
  assert.deepEqual(state, { 2999: { session: "worker-9", idleSince: NOW } });
  assert.equal(readFor(facts(), { agents: listing("working") }).kind, "moving");
  assert.deepEqual(nextStallState(state, [{ facts: facts(), reading: { kind: "moving", lastMoveAt: NOW } }] as never, NOW), {}, "working again: the clock is reset");
});

test("#2999 a partial listing neither starts nor resets the idle clock", () => {
  const partial = [{ label: "worker-9", status: "idle" }];
  assert.equal(claimReading(facts(), context({ agents: partial, idleSince: null })).kind, "moving", "nothing to remember yet");
  assert.deepEqual(readFor(facts(), { agents: partial, idleSince: ago(30) }), { kind: "idle-watch", since: ago(30) });
});

test("#2999 the nudge is the claim-stalled cause under the claim-stalled key, and the order spells the fields", () => {
  const holder = facts();
  const reading1 = claimReading(holder, context());
  const [order] = claimStalledOrders([{ facts: holder, reading: reading1 }] as never, NOW);
  assert.equal(order.cause, "claim-stalled");
  assert.equal(order.causeKey, nudgeKey("worker-9", 2999, NOW), "ONE key spelling, so the ledger's delivery and the release find it");
  assert.match(order.prompt, /Not-before: YYYY-MM-DDTHH:MM:SSZ/);
  assert.equal(order.resume, true);
});

test("#2999 the SECOND reading releases a no-PR holder that was told and moved nothing for N -- the controls answer, move or are not yet due", () => {
  const old = { claimedAt: ago(400) };
  const released = readFor(facts(old), { nudge: nudgeAgo(121), agents: listing("working") });
  assert.equal(released.kind, "release", "a nudge wakes its holder, so it is `working` by now: the status must not drop the memory");
  assert.equal((released as ReleaseReason).why, "stalled");
  assert.equal((released as IdleMark).idle, true, "and the release says it was the idle reading's, so the log names the cause");
  assert.equal(readFor(facts(old), { nudge: nudgeAgo(60) }).kind, "nudged", "told only 60 minutes ago: not yet due");
  assert.equal(readFor(facts(old), { nudge: nudgeAgo(null) }).kind, "nudged", "untold, short of twice N");
  assert.equal(readFor(facts(old), { nudge: nudgeAgo(null, 250) }).kind, "release", "untold, past twice N");
  assert.equal(readFor(facts({ ...old, waiting: "not before 2026-10-03" }), { nudge: nudgeAgo(121) }).kind, "waiting", "a field answers it");
});

test("#2999 before the clock's own interval a remembered idle nudge is HELD as `nudged` -- and a move after it, or going back to work with a field, drops it", () => {
  const nudge = { nudgedAt: ago(10), deliveredAt: ago(8), idle: true };
  const held = claimReading(facts(), context({ nudge, agents: listing("working") }));
  assert.equal(held.kind, "nudged", "base says `moving` (claimed 60 minutes ago): without the overlay the nudge memory would be dropped here");
  assert.deepEqual(nextStallState({}, [{ facts: facts(), reading: held }] as never, NOW), { 2999: { session: "worker-9", nudgedAt: ago(10), idle: true } });
  const committedHolder = facts({ commit: () => ago(5) });
  assert.equal(readFor(committedHolder, { nudge, idleSince: ago(2) }).kind, "idle-watch", "a commit after the nudge is a move: the idle clock starts afresh");
  assert.equal(readFor(committedHolder, { nudge, agents: listing("working") }).kind, "moving", "and a holder back at work is simply moving");
});

test("#2999 a holder with an open PR is NEVER released by the idle reading (agent-org#805: it is `pr-owned`, not `nudged`)", () => {
  const pr = { number: 2968, reviewDecision: "REVIEW_REQUIRED", labels: [], checksPending: false };
  const told = { nudgedAt: ago(400), deliveredAt: ago(300), idle: true };
  const held = claimReading(facts({ openPrs: 1, ownPrs: [pr], claimedAt: ago(500) }), context({ nudge: told }));
  assert.equal(held.kind, "pr-owned", "agent-org#805: an open PR is pr-owned, so the told memory neither releases it nor reads as a nudge");
  const longHeld = facts({ claimedAt: ago(500) });
  assert.equal(readFor(longHeld, { nudge: told }).kind, "release", "the control: the same memory on a holder with no PR releases");
});

const CHECK = { startedAt: "2026-10-02T11:00:00Z", completedAt: "2026-10-02T11:10:00Z" };
const RED = [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE", ...CHECK }];
const RED_TS = [{ name: "ts", status: "COMPLETED", conclusion: "FAILURE", ...CHECK }, { name: "gate", status: "COMPLETED", conclusion: "FAILURE", ...CHECK }];
const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS", ...CHECK }];
const redPr = ({ rollup = RED, ...over }: RedPrOptions = {}) => ({ number: 2968, reviewDecision: "REVIEW_REQUIRED", labels: [], checksPending: false, statusCheckRollup: rollup, ...over });
const declare = (state: string) => ({ kind: "excused", state, why: "its pull request is open" });
const onPr = (pr: object, over: object = {}) => facts({ openPrs: 1, ownPrs: [pr], claimedAt: ago(500), ...over });

test("#743 (1) POSITIVE CONTROL: an idle holder on a RED pull request that declared `waiting-review` is nudged, naming the failing check; the SAME holder green is still excused", () => {
  const holder = onPr(redPr(), { declared: declare("waiting-review") });
  const red = claimReading(holder, context({ idleSince: ago(11) }));
  assert.deepEqual([red.kind, (red as IdleMark).idle], ["nudge", true]);
  const [order] = claimStalledOrders([{ facts: holder, reading: red }] as never, NOW);
  assert.match(order.prompt, /ITS PULL REQUEST IS RED: #2968 \(`gate`\)/);
  assert.match(order.prompt, /FIX THE RED CHECK NOW/);
  assert.match(order.prompt, /NUDGE 1 OF 3/);
  assert.doesNotMatch(order.prompt, /YOU DECLARED/, "the text is the red check's, not the declaration's");
  const green = claimReading(onPr(redPr({ rollup: GREEN }), { declared: declare("waiting-review") }), context({ idleSince: ago(11) }));
  assert.deepEqual(green, { kind: "pr-owned" }, "NEGATIVE CONTROL: green checks, the same declaration: excused as before");
});

/** A red holder that declared `state` is nudged, and the same holder green is excused. */
function assertDeclaredRedAndGreen(state: string) {
  const red = onPr(redPr(), { declared: declare(state) });
  const green = onPr(redPr({ rollup: GREEN }), { declared: declare(state) });
  assert.equal(readFor(red, { idleSince: ago(11) }).kind, "nudge", state);
  assert.equal(readFor(green, { idleSince: ago(11) }).kind, "pr-owned", `${state}, green`);
}

test("#743 (1) `waiting-ci` is voided by a red check too, `done` is not, and a declaration is read only for the pull request's own red", () => {
  for (const state of ["waiting-ci", "waiting-review"]) assertDeclaredRedAndGreen(state);
  const lapsed = onPr(redPr(), { declared: declare("done") });
  assert.equal(readFor(lapsed, { idleSince: ago(11) }).kind, "pr-owned", "`done` lapses on its own facts, not on a red check");
});

test("#743 (1) the clock for a red pull request is M (10 minutes) with or without a declaration, and N (30) for the green one; a young red pull request has no grace", () => {
  assert.equal(STOPPED_CLAIMANT_MS / MIN, 10);
  const declaredRed = onPr(redPr(), { declared: declare("waiting-ci") });
  const redHolder = onPr(redPr());
  const greenHolder = onPr(redPr({ rollup: GREEN }));
  const redChecked = withRedChecks([redPr()]) as never;
  const greenChecked = withRedChecks([redPr({ rollup: GREEN })]) as never;
  assert.equal(readFor(declaredRed, { idleSince: ago(5) }).kind, "idle-watch", "5 minutes idle: not yet");
  assert.equal(readFor(redHolder, { idleSince: ago(11) }).kind, "nudge", "red: told at 11 minutes");
  assert.equal(readFor(greenHolder, { idleSince: ago(11) }).kind, "pr-owned", "CONTROL (agent-org#805): the same holder green is never a nudge, whatever its idle time");
  assert.equal(idleLimitMs({ built: true, prs: redChecked }), STOPPED_CLAIMANT_MS);
  assert.equal(idleLimitMs({ built: true, prs: greenChecked }), IDLE_CLAIMANT_MS);
  assert.equal(idleLimitMs({ prs: redChecked }), IDLE_CLAIMANT_MS, "a caller that does not say `built` keeps N, as for the stopped clock");
  const young = { createdAt: new Date(ago(5)).toISOString() };
  const youngRed = onPr(redPr({ rollup: RED, ...young }));
  const youngGreen = onPr(redPr({ rollup: GREEN, ...young }));
  assert.equal(readFor(youngRed, { idleSince: ago(11) }).kind, "nudge", "a red pull request opened 5 minutes ago is no review the org owes");
  assert.equal(readFor(youngGreen, { idleSince: ago(50) }).kind, "pr-owned", "CONTROL: a young GREEN one is, as #4017 ruled");
});

test("#743 (1) what a red check does NOT void: a pull request's own `awaiting-evidence` label, a row's wait, and a red that is only a hold's own jobs", () => {
  const evidence = redPr({ rollup: RED, labels: [{ name: EVIDENCE_LABEL }] });
  assert.equal(readFor(onPr(evidence), { idleSince: ago(50) }).kind, "pr-owned", "the holder named a wait as a field on the pull request itself");
  const waitHeld = onPr(redPr(), { waitKind: "not-before" });
  assert.equal(readFor(waitHeld, { idleSince: ago(50) }).kind, "pr-owned", "and a row's field");
  const held = redPr({ rollup: RED, labels: [{ name: `${HOLD_LABEL_PREFIX}worker-9` }] });
  assert.deepEqual(redOwnPrs(withRedChecks([held]) as never), [], "`gate` red under a hold is the hold speaking (red-pr.ts)");
  const heldTs = redPr({ rollup: RED_TS, labels: held.labels });
  const greenOnly = redPr({ rollup: GREEN });
  assert.deepEqual(redOwnPrs(withRedChecks([heldTs]) as never), [{ number: 2968, repoKey: undefined, checks: ["ts"] }], "CONTROL: `ts` red under the same hold is a breakage");
  assert.deepEqual(redOwnPrs(withRedChecks([greenOnly]) as never), []);
  assert.deepEqual(redOwnPrs(withRedChecks([{ number: 1, reviewDecision: null }, undefined as never])), [], "no rollup on the pull request is not red");
});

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

test("#743 (1) with NO declaration read, a red check is not excused by a reviewer's pane, an approval or a check still running either -- and green is, as #2999 ruled", () => {
  const reviewer = listing("idle", [{ label: "reviewer-2968", status: "working" }]);
  const oneRunning = [...RED, { name: "ts", status: "IN_PROGRESS", ...CHECK, completedAt: "0001-01-01T00:00:00Z" }];
  const cases: [string, object, object][] = [
    ["a reviewer's pane", redPr(), { agents: reviewer }],
    ["an approval", redPr({ rollup: RED, reviewDecision: "APPROVED" }), {}],
    ["another check still running", redPr({ rollup: oneRunning, checksPending: true }), {}],
  ];
  for (const [what, pr, more] of cases) {
    assert.equal(readFor(onPr(pr), { idleSince: ago(11), ...more }).kind, "nudge", `${what}: the failure is the holder's to fix`);
  }
  const greenReviewed = onPr(redPr({ rollup: GREEN }));
  const approvedGreen = onPr(redPr({ rollup: GREEN, reviewDecision: "APPROVED" }));
  assert.equal(readFor(greenReviewed, { idleSince: ago(50), agents: reviewer }).kind, "pr-owned", "CONTROL: green with the same reviewer is the wait it always was");
  assert.equal(readFor(approvedGreen, { idleSince: ago(50) }).kind, "pr-owned", "and green and approved is the queue's");
});

test("#743 (2) a holder with NO pull request is not counted: the same remembered nudge, idle again, stays `nudged` with `idleAgain` (#860) and is never re-nudged", () => {
  const noPr = facts({ claimedAt: ago(60) });
  const told = { nudgedAt: ago(40), deliveredAt: ago(32), idle: true };
  const held = claimReading(noPr, context({ nudge: told, idleSince: ago(35) })) as HeldReading;
  assert.deepEqual([held.kind, held.idleAgain, held.count], ["nudged", true, undefined]);
  const counted = claimReading(onPr(redPr(), { claimedAt: ago(60) }), context({ nudge: told, idleSince: ago(35) })) as typeof held;
  assert.deepEqual([counted.kind, counted.count], ["nudge", 2], "CONTROL: the same memory on a RED holder with a pull request open is the second nudge (the red exception)");
  const greenOld = onPr(redPr({ rollup: GREEN }), { claimedAt: ago(60) });
  assert.equal(readFor(greenOld, { nudge: told, idleSince: ago(35) }).kind, "pr-owned", "agent-org#805: a GREEN holder with the same memory is pr-owned");
});

test("#743 (2) the THIRD unanswered nudge releases a holder with a pull request open, and the second does not -- the pull request is left as it is", () => {
  const holder = onPr(redPr());
  const told = (count?: number) => ({ nudgedAt: ago(100), deliveredAt: ago(90), idle: true, ...(count === undefined ? {} : { count }) });
  const first = claimReading(holder, context({ nudge: told() })) as TimedNudgeReading;
  assert.deepEqual([first.kind, first.count, first.unanswered], ["nudge", 2, ago(100)], "one unanswered nudge: the second is sent, and carries the first");
  const second = claimReading(holder, context({ nudge: told(2) })) as typeof first;
  assert.deepEqual([second.kind, second.count, second.unanswered], ["nudge", 3, ago(100)], "TWO unanswered: the third is sent, NOT a release");
  const third = claimReading(holder, context({ nudge: told(MAX_UNANSWERED_NUDGES) })) as ReleaseReading;
  assert.deepEqual([third.kind, third.why, third.count, third.openPrs, third.nudgedAt, third.idleSince], ["release", "stalled", 3, undefined, ago(100), ago(50)]);
  const [release] = claimStalledOrders([{ facts: holder, reading: third }] as never, NOW) as ReleaseOrder[];
  assert.deepEqual([release.release.why, release.release.nudges, release.release.answer, release.release.openPrs], ["stalled", 3, undefined, undefined],
    "the SAME path as the no-PR release: no `answer`, so the row goes back to `ready`; and no `openPrs`, so the pull request is not what the performer holds the row for");
  assert.match(release.prompt, /3 nudges went unanswered/);
  assert.match(release.prompt, /open pull request is left as it is/);
});

test("#743 (2) CONTROLS: an undelivered nudge, one delivered inside the period, and a holder back at work are not unanswered", () => {
  const holder = onPr(redPr());
  const at = (over: object) => claimReading(holder, context({ nudge: { nudgedAt: ago(100), deliveredAt: ago(90), idle: true, count: 3, ...over } }));
  assert.equal(at({ deliveredAt: null }).kind, "nudged", "never delivered: the holder was not told, so nothing is unanswered");
  assert.equal(at({ deliveredAt: ago(5) }).kind, "nudged", "delivered 5 minutes ago: not yet a full idle period after it");
  assert.equal(at({}).kind, "release", "and the same nudge delivered 90 minutes ago, idle since, is the third unanswered");
  const working = claimReading(holder, context({ nudge: { nudgedAt: ago(100), deliveredAt: ago(90), idle: true, count: 3 }, agents: listing("working") }));
  assert.equal(working.kind, "nudged", "a nudge wakes its holder: `working` is read as still inside the nudge, the count is kept and nothing is released on a working holder");
  assert.deepEqual(nextStallState({}, [{ facts: holder, reading: working }] as never, NOW), { 2999: { session: "worker-9", nudgedAt: ago(100), idle: true, nudges: 3 } });
});

test("#743 (2) a nudge ANSWERED by a commit, a push, a new pull request or a new claim resets the count; a comment or a changed file does not", () => {
  const told = { nudgedAt: ago(100), deliveredAt: ago(90), idle: true, count: 3 };
  const reading = (f: Parameters<typeof claimReading>[0], over: object = {}) => claimReading(f, context({ nudge: told, ...over }));
  const stalled = reading(onPr(redPr()));
  assert.equal(stalled.kind, "release", "the unanswered third, as above: the control for every reset below");
  const openedAt = new Date(ago(20)).toISOString();
  for (const [what, holder] of [
    ["a commit", onPr(redPr(), { commit: () => ago(20) })],
    ["a push", onPr(redPr(), { push: () => ago(20) })],
    ["a pull request opened", onPr(redPr({ rollup: RED, createdAt: openedAt }))],
    ["a new claim", onPr(redPr(), { claimedAt: ago(20) })],
  ] as const) {
    const again = reading(holder) as NudgeReading;
    assert.deepEqual([what, again.kind, again.count, again.unanswered], [what, "nudge", undefined, undefined], `${what}: a FIRST reading again, numbered 1`);
  }
  const committed = onPr(redPr(), { commit: () => ago(20) });
  const commented = onPr(redPr(), { comment: ago(20) });
  const changedFile = onPr(redPr(), { file: () => ago(20) });
  const committedBefore = onPr(redPr(), { commit: () => ago(150) });
  assert.equal(reading(committed, { agents: listing("working") }).kind, "pr-owned", "back at work after the commit: the memory is dropped");
  assert.equal(reading(commented).kind, "release", "a ROW COMMENT after the nudge is not progress: it was the clock's move, not the stall's end");
  assert.equal(reading(changedFile).kind, "release", "nor is a changed file");
  assert.equal(reading(committedBefore).kind, "release", "a commit BEFORE the nudge is not an answer to it");
});

test("#743 (2) the count is kept in the memory (absent for the first), rides the order, and files one failure event per unanswered nudge", () => {
  const holder = onPr(redPr());
  const first = claimReading(holder, context({ idleSince: ago(50) }));
  assert.deepEqual(nextStallState({}, [{ facts: holder, reading: first }] as never, NOW), { 2999: { session: "worker-9", nudgedAt: NOW, idle: true } }, "the first nudge writes what it always wrote");
  const second = claimReading(holder, context({ nudge: { nudgedAt: ago(100), deliveredAt: ago(90), idle: true } }));
  assert.deepEqual(nextStallState({}, [{ facts: holder, reading: second }] as never, NOW), { 2999: { session: "worker-9", nudgedAt: NOW, idle: true, nudges: 2 } });
  const [order] = claimStalledOrders([{ facts: holder, reading: second }] as never, NOW);
  assert.equal(order.causeKey, nudgeKey("worker-9", 2999, NOW), "a NEW key: the previous nudge's delivery must not read as this one's");
  assert.notEqual(order.causeKey, nudgeKey("worker-9", 2999, ago(100)));
  assert.match(order.prompt, /NUDGE 2 OF 3/);
  assert.deepEqual(stalledNudgeEvents([{ facts: holder, reading: second }] as never, NOW).map((event) => event.ref), [`worker-9/#2999/${ago(100)}`], "the nudge it superseded was unanswered");
  assert.deepEqual(stalledNudgeEvents([{ facts: holder, reading: first }] as never, NOW), [], "CONTROL: a first nudge is the guard working, not an event (#4826)");
  const released = claimReading(holder, context({ nudge: { nudgedAt: ago(40), deliveredAt: ago(30), idle: true, count: 3 } }));
  assert.equal(released.kind, "release");
  assert.deepEqual(nextStallState({}, [{ facts: holder, reading: released }] as never, NOW), { 2999: { session: "worker-9", nudgedAt: ago(40), idle: true, nudges: 3, idleSince: ago(50) } },
    "a release not yet performed keeps what it needs to be read as a release again next tick");
});

test("#743 (2) a holder with a RED pull request is counted, a GREEN one is not nudged at all (agent-org#805); a holder with NO pull request is told nothing new", () => {
  const green = onPr(redPr({ rollup: GREEN }));
  assert.deepEqual(claimStalledOrders([{ facts: green, reading: readFor(green) }] as never, NOW), [], "CONTROL: a green holder, idle, gets no order");
  const red = onPr(redPr());
  const [order] = claimStalledOrders([{ facts: red, reading: claimReading(red, context()) }] as never, NOW);
  assert.match(order.prompt, /RED: /, "the red-check nudge is the exception the ruling names");
  const none = facts();
  const [plain] = claimStalledOrders([{ facts: none, reading: claimReading(none, context()) }] as never, NOW);
  assert.doesNotMatch(plain.prompt, /NUDGE \d OF/);
  assert.equal(plain.prompt, stoppedNudgePrompt({ row: 2999, branch: "agent/x-2999", idleMinutes: 50, releaseMinutes: 120, canRelease: true }), "byte-identical to today's");
  assert.match(redCheckNudgePrompt({ row: 5, branch: null, idleMinutes: 10, red: [{ number: 38, repoKey: "agent-org", checks: ["gate", "ts"] }], nudge: 3 }),
    /RED: agent-org#38 \(`gate`, `ts`\)/, "a pull request in another tracked repository is named by its key");
});

const BRANCH = "agent/x-2999";
const pullRequestWith = (statusCheckRollup: object[]) => ({ number: 2968, headRefName: BRANCH, reviewDecision: "REVIEW_REQUIRED", labels: [], statusCheckRollup });
const claimRow = (body: string, labels: string[] = []) => ({ number: 2999, title: "row", body, blockedBy: { nodes: [] },
  labels: ["in-progress", "session:worker-9", ...labels].map((name) => ({ name })) });
const claimComment = { body: claimRecordComment({ session: "worker-9", branch: BRANCH, worktree: "../wt-2999" }), createdAt: new Date(ago(200)).toISOString(),
  author: { login: "a11ign-ai-workers" } };
/**
 * A clean, absent tree: the holder holds nothing, so a declared wait releases it rather than leaving it holding a slot.
 */
const noGit = { git: () => ({ status: 0, out: "" }), exists: () => false, mtime: () => null };

/**
 * Runs `gateTick` over a state directory in which `worker-9` declared `declaration` 100 minutes ago.
 * @param row the row, as `claimRow` builds it
 * @param declaration what `worker-9` declared, without its session and time
 * @param options the options `gateTick` takes, except the state directory, which this sets
 */
function declaredTick(row: object, declaration: Omit<Declaration, "session" | "at">, options: Omit<Parameters<typeof gateTick>[1], "stateDir"> = {}) {
  const base = tmpdir();
  const directory = mkdtempSync(join(base, "idle-claimant-declared-"));
  try {
    writeDeclaration(`${directory}/${WORKER_STATE_DIR}`, { session: "worker-9", at: ago(100), ...declaration });
    return gateTick(row, { ...options, stateDir: directory });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function gateTick(row: object, { prs = [] as object[], agents = listing("idle"), memory = { 2999: { session: "worker-9", idleSince: ago(50) } } as Record<string, unknown>, stateDir: stateDirectory = "/state" } = {}) {
  return claimStallTick({ rows: [row], claimedComments: [{ number: 2999, comments: [claimComment] }], openPrs: prs, mergedPrs: null, io: noGit,
    repo: "/repo", now: NOW, restartAt: null, agents, stateDir: stateDirectory, ledger: () => "", log: () => undefined,
    read: () => structuredClone(memory), write: () => undefined } as never) as GateTickOrder[];
}

/**
 * The orders that ask the holder something. A release is not a nudge: a holder holding nothing on a declared wait is released instead.
 * @param orders the gate's orders; a release carries a `release` field
 */
const nudgesOf = (orders: ReleasableOrder[]) => orders.filter((o) => o.release === undefined);
const nudgesFor = (row: object) => nudgesOf(gateTick(row));

test("#2999 through the gate: a row carrying a future `Not-before:` or `needs:chairman` is not nudged, and the same row without one IS", () => {
  assert.equal(gateTick(claimRow("")).length, 1, "the control: an idle holder with no field is nudged");
  assert.equal(nudgesFor(claimRow("Not-before: 2099-01-01")).length, 0);
  assert.equal(nudgesFor(claimRow("", ["needs:chairman"])).length, 0);
  assert.equal(nudgesFor(claimRow("", ["answer:product-manager"])).length, 0, "an answer owed by ANOTHER session is a wait");
  for (const wait of [claimRow("Not-before: 2099-01-01"), claimRow("", ["needs:chairman"]), claimRow("", ["answer:product-manager"])]) {
    assert.deepEqual(gateTick(wait).map((o) => o.release?.why), ["wait"]);
  }
  assert.equal(gateTick(claimRow("", ["answer:worker-9"])).length, 1, "an answer owed BY THE HOLDER is the row waiting on the holder, which `declaredWait` already refuses to read as one");
});

test("#2999 through the gate (agent-org#805): an open PR is never nudged for its checks, the newest run or not; with no open PR the declared wait lapses and the holder is nudged", () => {
  const stale = { name: "gate", status: "IN_PROGRESS", startedAt: "2026-10-02T10:00:00Z", completedAt: "0001-01-01T00:00:00Z" };
  const done = { name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-02T10:05:00Z", completedAt: "2026-10-02T10:09:00Z" };
  const newer = { name: "gate", status: "IN_PROGRESS", startedAt: "2026-10-02T10:20:00Z", completedAt: "0001-01-01T00:00:00Z" };
  const waitingCi = { state: "waiting-ci" as const, pr: { number: 2968 } };
  assert.equal(declaredTick(claimRow(""), waitingCi, { prs: [pullRequestWith([stale, done])] }).length, 0, "agent-org#805: an open PR is never nudged, whichever run is the newest");
  assert.equal(declaredTick(claimRow(""), waitingCi, { prs: [pullRequestWith([done, newer])] }).length, 0, "agent-org#805: the pending run NEWER than the completed one does not make it a nudge either");
  assert.equal(declaredTick(claimRow(""), waitingCi, { prs: [] }).length, 1, "CONTROL: with no open PR the declared wait has lapsed and the holder is nudged");
  assert.equal(gateTick(claimRow(""), { prs: [pullRequestWith([done, newer])] }).length, 0, "agent-org#805: and the same open PR with NOTHING declared is not nudged");
});

test("#2999 through the gate (agent-org#805): an open PR is never nudged, declared or not, reviewer or not; with no PR the undeclared holder is nudged; `claimFactsFrom` carries the PR", () => {
  const pr = { number: 2968, headRefName: BRANCH, reviewDecision: "REVIEW_REQUIRED", labels: [], checksPending: false };
  const reviewer = listing("idle", [{ label: "reviewer-2968", status: "working" }]);
  assert.equal(gateTick(claimRow(""), { prs: [pr] }).length, 0, "agent-org#805: an open PR is never a nudge, declared or not");
  assert.equal(gateTick(claimRow(""), { prs: [pr], agents: reviewer }).length, 0, "and a reviewer's pane changes nothing: the open PR is the holder's");
  assert.equal(gateTick(claimRow(""), { prs: [] }).length, 1, "CONTROL: with NO open pull request the undeclared holder is nudged");
  assert.equal(declaredTick(claimRow(""), { state: "waiting-review", pr: { number: 2968 } }, { prs: [pr], agents: reviewer }).length, 0, "declared, the same holder is waiting");
  assert.equal(declaredTick(claimRow(""), { state: "waiting-review", pr: { number: 2969 } }, { prs: [pr] }).length, 0, "agent-org#805: a declaration for ANOTHER pull request does not make this one a nudge either");
  const built = claimFactsFrom({ row: 2999, session: "worker-9", waiting: null, blockedBy: [], comments: [claimComment], openPrs: [pr], mergedPrs: null,
    repo: "/repo", waitKind: "not-before" }, noGit as never) as BuiltFacts;
  assert.deepEqual(built.ownPrs, [pr]);
  assert.equal(built.waitKind, "not-before");
});
