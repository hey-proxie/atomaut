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
import { idleClaimantReading, IDLE_CLAIMANT_MINUTES, IDLE_CLAIMANT_MS, IDLE_STATUSES, redOwnPrs, idleLimitMs } from "../../claims/idle-claimant.ts";
import { HOLD_PREFIX } from "../../pulls/pr-hold-state.ts";
import { brokenChecks } from "../../pulls/red-pr.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { AgentRow, IdleClockReading, ReadingOptions, RedPrOptions } from "./idle-claimant.types.ts";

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

const CHECK = { startedAt: "2026-10-02T11:00:00Z", completedAt: "2026-10-02T11:10:00Z" };
const RED = [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE", ...CHECK }];
const RED_TS = [{ name: "ts", status: "COMPLETED", conclusion: "FAILURE", ...CHECK }, { name: "gate", status: "COMPLETED", conclusion: "FAILURE", ...CHECK }];
const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS", ...CHECK }];
const redPr = ({ rollup = RED, ...over }: RedPrOptions = {}) => ({ number: 2968, reviewDecision: "REVIEW_REQUIRED", labels: [], checksPending: false, statusCheckRollup: rollup, ...over });
test("#743 (1) ONE DECIDER, NO CYCLE: `idle-claimant.ts` imports neither `red-pr.ts` nor `pr-hold-state.ts`, and the red it reads is `brokenChecks`' answer, handed in by the caller", () => {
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
    assert.deepEqual(redOwnPrs([{ ...pr, failingChecks: expected }] as never).flatMap((r) => r.checks), expected);
    return expected.length;
  });
  assert.ok(answers.some((n) => n > 0) && answers.includes(0), "CONTROL: the fixtures are not all one answer");
  assert.deepEqual(redOwnPrs([redPr({ rollup: RED })] as never), []);
  assert.equal(idleLimitMs({ built: true, prs: [redPr({ rollup: RED })] as never }), IDLE_CLAIMANT_MS);
});
