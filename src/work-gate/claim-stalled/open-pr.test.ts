/**
 * The claim-stall gate for a holder with an open pull request: never a nudge for its age, and the red-check nudges and their release.
 */
import { afterEach, test } from "node:test";





import { mkdtempSync, rmSync, writeFileSync } from "node:fs";





import { tmpdir } from "node:os";





import { join } from "node:path";





import assert from "node:assert/strict";
import { STALL_INTERVAL_MS, claimReading } from "../../claim-stall/stall-causes-and-claim-readings.ts";





import { StallMemory } from "../../claim-stall/stall-memory.test.support.ts";





import { WORKER_STATE_DIR, writeDeclaration, type Declaration } from "../../agents/worker-state.ts";





import { forgetActivation } from "../../plugins/active.ts";





import { BRANCH, CEO_ORCH, MIN, NOW, N_MIN, OPEN_PR, ago, claim, firstTickOf, iso, nudgeDelivered, tickWith, withOpenPr } from "./claim-stalled-fixture.ts";
import type { Facts, World } from "./claim-stalled-fixture.types.ts";
import type { HolderEntry, IdleFlag, NudgeCount, NudgedEntry } from "./open-pr.types.ts";







afterEach(() => forgetActivation());

/**
 * THE FIVE `claim-stalled` NUDGES #4017 MEASURED, each typed while a pull request closing the row was open (read 2026-10-07): the pull request's age in whole
 * minutes at the nudge (`created_at` from `gh api repos/<repo>/pulls/<n>`, the nudge time from the wake ledger's `nudge-<ms>` key), and its repository.
 * None had a reviewer seat yet (the gate woke `reviewer-<n>` 14 to 160 minutes AFTER the nudge) and none carried a hold or `awaiting-evidence`, so the #2999
 * overlay read each as an idle holder with no wait the org can read. A reading at a moment: the ages are the ones the nudge times gave.
 */
const NUDGED_WITH_A_PR_OPEN = [
  { row: 3560, pr: 210, repoKey: "agent-org", ageMin: 54 }, { row: 3591, pr: 211, repoKey: "agent-org", ageMin: 53 },
  { row: 3719, pr: 3721, repoKey: undefined, ageMin: 74 }, { row: 3787, pr: 3802, repoKey: undefined, ageMin: 59 },
  { row: 3993, pr: 3997, repoKey: undefined, ageMin: 52 },
];
const IDLE_HOLDER = [...CEO_ORCH, { label: "worker-7", status: "idle" }];
const IDLE_FOR_N = { now: NOW, restartAt: null, nudge: null, agents: IDLE_HOLDER, goneSince: null, idleSince: ago(50) } as Parameters<typeof claimReading>[1];
/**
 * An open pull request of the holder's: green, no review asked of anybody, nothing held -- the shape every one of the five had.
 * @param ageMs how old the pull request is, in ms, or `undefined` for no `createdAt`
 * @param over the fields that override the defaults
 */
const unreviewedPr = (ageMs: number | undefined, over: object = {}) => ({ number: 9, headRefName: BRANCH, reviewDecision: "REVIEW_REQUIRED", labels: [{ name: "session:worker-7" }],
  checksPending: false, ...(ageMs === undefined ? {} : { createdAt: iso(NOW - ageMs) }), ...over });
const holderWith = (pr: object | null): Facts => ({ ...withOpenPr(), openPrs: pr === null ? 0 : 1, ownPrs: pr === null ? [] : [pr],
  comment: ago(60), commit: () => ago(60), push: () => ago(60) } as Facts);

test("#4017 each of the five measured shapes -- an idle holder, a pull request of its own opened under an hour ago, no reviewer yet -- reads `pr-owned`, never a nudge", () => {
  for (const { row, pr, repoKey, ageMin } of NUDGED_WITH_A_PR_OPEN) {
    const shape = holderWith(unreviewedPr(ageMin * MIN, { number: pr, ...(repoKey === undefined ? {} : { repoKey }) }));
    assert.deepEqual(claimReading(shape, IDLE_FOR_N), { kind: "pr-owned" }, `#${row}: ${repoKey ?? "a11ign"}#${pr}, ${ageMin} minutes old`);
  }
});

test("#4017 CONTROLS (age rule withdrawn by agent-org#805): an open pull request of the holder's reads `pr-owned` at ANY age, and only a holder with NO open pull request is nudged", () => {
  const nudged = (facts: Facts) => claimReading(facts, IDLE_FOR_N);
  const stood = nudged(holderWith(unreviewedPr(STALL_INTERVAL_MS)));
  assert.equal(stood.kind, "pr-owned", "agent-org#805: AT the interval the open pull request is still the holder's, and is still never a nudge (was: #2968's 171 minutes read as idle)");
  const justShort = nudged(holderWith(unreviewedPr(STALL_INTERVAL_MS - 1)));
  assert.equal(justShort.kind, "pr-owned", "one millisecond short of it: pr-owned, as before");
  const noAge = nudged(holderWith(unreviewedPr(undefined)));
  assert.equal(noAge.kind, "pr-owned", "agent-org#805: an age the list did not carry no longer matters either: the pull request is open");
  const notADate = nudged(holderWith(unreviewedPr(undefined, { createdAt: "not a date" })));
  assert.equal(notADate.kind, "pr-owned", "agent-org#805: nor one that does not parse");
  const none = nudged(holderWith(null));
  assert.deepEqual([none.kind, (none as IdleFlag).idle], ["nudge", true], "CONTROL: NO open pull request and no wait is nudged, as before");
  const oldAndNew = nudged({ ...holderWith(unreviewedPr(STALL_INTERVAL_MS + MIN)), openPrs: 2,
    ownPrs: [unreviewedPr(STALL_INTERVAL_MS + MIN), unreviewedPr(10 * MIN, { number: 10 })] } as Facts);
  assert.equal(oldAndNew.kind, "pr-owned", "a holder that opened a second pull request ten minutes ago has just MOVED");
});

function unreadableStateDirectory() {
  const unreadable = mkdtempSync(join(tmpdir(), "claim-stalled-unreadable-"));
  writeFileSync(join(unreadable, WORKER_STATE_DIR), "a file where the directory should be");
  return unreadable;
}

function assertUnreadableStateSendsNothing(unreadable: string) {
  const memory = () => ({ 2407: { session: "worker-7", idleSince: ago(50) } });
  const young = tickWith({}, [claim(600)], { agents: IDLE_HOLDER, memory: memory(), stateDir: unreadable, prs: [{ ...OPEN_PR, createdAt: iso(ago(54)) }] });
  assert.deepEqual(young.orders, [], "a pull request opened 54 minutes ago is the review the org owes, not the holder stalling");
  const aged = tickWith({}, [claim(600)], { agents: IDLE_HOLDER, memory: memory(), stateDir: unreadable, prs: [{ ...OPEN_PR, createdAt: iso(ago(N_MIN + 1)) }] });
  assert.deepEqual(aged.orders, [], "agent-org#805: a minute past the interval, the open pull request is still never a nudge");
  const none = tickWith({}, [claim(600)], { agents: IDLE_HOLDER, memory: memory(), stateDir: unreadable });
  assert.equal(none.orders.length, 1, "CONTROL: the same fixture with NO pull request still reaches the holder");
  assert.match(none.orders[0].prompt, /NOTHING ON IT HAS MOVED/, "with no pull request the clock's order is the one that reaches it");
}

test("#4017 the tick: an open pull request of an idle holder sends nothing while the state directory cannot be read, young or aged past the interval; with NO pull request the idle nudge IS sent", () => {
  const unreadable = unreadableStateDirectory();
  try {
    assertUnreadableStateSendsNothing(unreadable);
  } finally {
    rmSync(unreadable, { recursive: true, force: true });
  }
});

function assertDeclaredPrsAreNotNudged(waiting: string, other: string) {
  const memory = () => ({ 2407: { session: "worker-7", idleSince: ago(50) } });
  const young = [{ ...OPEN_PR, createdAt: iso(ago(54)) }];
  const none = tickWith({}, [claim(600)], { agents: IDLE_HOLDER, memory: memory(), prs: young });
  assert.deepEqual(none.orders, [], "agent-org#805: nothing declared, and the 54-minute-old pull request is still never a nudge");
  assert.deepEqual(tickWith({}, [claim(600)], { agents: IDLE_HOLDER, memory: memory(), prs: young, stateDir: waiting }).orders, [], "declared for #9, which is open and awaiting review: no nudge");
  assert.deepEqual(tickWith({}, [claim(600)], { agents: IDLE_HOLDER, memory: memory(), prs: young, stateDir: other }).orders, [], "agent-org#805: a declaration naming another pull request does not make this one a nudge either");
  const noPr = tickWith({}, [claim(600)], { agents: IDLE_HOLDER, memory: memory() });
  assert.equal(noPr.orders.length, 1, "CONTROL: with NO open pull request, the holder is nudged");
  assert.match(noPr.orders[0].prompt, /NOTHING ON IT HAS MOVED/);
}

const declared = (declaration: Omit<Declaration, "session" | "at">) => {
  const directory = mkdtempSync(join(tmpdir(), "claim-stalled-declared-"));
  writeDeclaration(`${directory}/${WORKER_STATE_DIR}`, { session: "worker-7", at: ago(30), ...declaration });
  return directory;
};

test("#460 the tick (declarations no longer decide an open pull request, agent-org#805): an idle holder with an open pull request is never nudged, declared or not; with no pull request, nothing declared is nudged", () => {
  const waiting = declared({ state: "waiting-review", pr: { number: 9 } });
  const other = declared({ state: "waiting-review", pr: { number: 10 } });
  try {
    assertDeclaredPrsAreNotNudged(waiting, other);
  } finally {
    rmSync(waiting, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});

/**
 * THE WHOLE LIFE OF ONE STALL THROUGH THE REAL TICK, the memory in a map and the wake ledger as a string: at agent-org#713 and #736 two holders sat idle on red pull
 * requests for hours at `nudged`, never released. THE CONTROL FOR EACH STEP IS THE ONE BEFORE IT: the third nudge is a release only because the second is a nudge, and
 * a commit resets the count only because the same tick without it carries it on.
 */
const RED_ROLLUP = [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-09-25T14:00:00Z", completedAt: "2026-09-25T14:10:00Z" }];
const GREEN_ROLLUP = [{ ...RED_ROLLUP[0], conclusion: "SUCCESS" }];
const prWith = (rollup: object[]) => ({ ...OPEN_PR, createdAt: iso(ago(300)), statusCheckRollup: rollup, labels: [{ name: "session:worker-7" }] });

function redDeclaredStateDirectory() {
  const directory = mkdtempSync(join(tmpdir(), "claim-stalled-red-"));
  writeDeclaration(`${directory}/${WORKER_STATE_DIR}`, { session: "worker-7", at: ago(30), state: "waiting-review", pr: { number: 9 } });
  return directory;
}

const NO_COMMIT: World = { commit: null };

function assertRedRollupNudgesThenReleases(directory: string) {
  const comments = [claim(600)];
  const idleSince = ago(11);
  const green = tickWith({ commit: null }, comments, { agents: IDLE_HOLDER, memory: { 2407: { session: "worker-7", idleSince } }, prs: [prWith(GREEN_ROLLUP)], stateDir: directory });
  assert.deepEqual(green.orders, [], "NEGATIVE CONTROL: the declared holder with green checks is excused");

  const memory = new StallMemory({ 2407: { session: "worker-7", idleSince } });
  const prs = [prWith(RED_ROLLUP)];
  let ledger = "";
  const at = (minutes: number, world: World = NO_COMMIT) => tickWith(world, comments, { agents: IDLE_HOLDER, memory, prs, stateDir: directory, ledger, now: NOW + minutes * MIN });
  const delivered = (nudgedAtMinutes: number) => { ledger += nudgeDelivered(NOW + nudgedAtMinutes * MIN, NOW + (nudgedAtMinutes + 1) * MIN); };
  const entry = () => memory.read()["2407"] as HolderEntry;

  const one = at(0);
  assert.equal(one.orders.length, 1, "POSITIVE CONTROL: the same holder, red, is nudged on the first tick past M");
  assert.match(one.orders[0].prompt, /PULL REQUEST IS RED: #9 \(`gate`\)/);
  assert.match(one.orders[0].prompt, /NUDGE 1 OF 3/);
  assert.deepEqual([entry().nudgedAt, entry().nudges], [NOW, undefined]);
  delivered(0);
  assert.deepEqual(at(2).orders, [], "delivered, and the holder is not idle again for a full period yet");
  const two = at(12);
  assert.deepEqual(two.orders.map((o) => o.release), [undefined], "ONE unanswered nudge: the second nudge, not a release");
  assert.match(two.orders[0].prompt, /NUDGE 2 OF 3/);
  assert.notEqual(two.orders[0].causeKey, one.orders[0].causeKey);
  assert.deepEqual([entry().nudgedAt, entry().nudges], [NOW + 12 * MIN, 2]);
  delivered(12);
  assert.deepEqual(at(14).orders, []);

  const afterTwo = memory.read();
  const three = at(24);
  assert.match(three.orders[0].prompt, /NUDGE 3 OF 3/);
  assert.equal(three.orders[0].release, undefined, "TWO unanswered: still a nudge");
  delivered(24);
  assert.deepEqual(at(26).orders, []);
  const last = at(36);
  assert.equal(last.orders.length, 1);
  assert.equal(last.orders[0].release!.why, "stalled", "THREE unanswered, a pull request open: released");
  assert.equal(last.orders[0].release!.row, 2407);
  assert.equal(last.orders[0].release!.session, "worker-7");
  assert.equal(last.orders[0].release!.openPrs, undefined, "the open pull request is not what the row is held for: it goes back to the pool as every stall release did");
  assert.equal(last.orders[0].release!.answer, undefined);
  assert.equal(entry().nudges, 3, "and the release not yet performed is read as a release again next tick");
  assert.equal(at(37).orders[0]?.release?.why, "stalled");

  memory.write(afterTwo);
  const reset = at(24, { commit: 5 });
  assert.equal(reset.orders.length, 1);
  assert.match(reset.orders[0].prompt, /NUDGE 1 OF 3/);
  assert.equal(entry().nudges, undefined, "a nudge answered by a new commit resets the count");
  assert.equal(entry().nudgedAt, NOW + 24 * MIN);
}

test("#743 the tick: red + `waiting-review` is nudged naming the check and green + `waiting-review` is not; three nudges move nothing, and the third is followed by the release", () => {
  const directory = redDeclaredStateDirectory();
  try {
    assertRedRollupNudgesThenReleases(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("#743 the tick: a holder with NO pull request is released exactly as before -- one nudge, then N after its delivery -- and never counted", () => {
  const { memory, comments, first } = firstTickOf(claim);
  assert.equal(first.orders.length, 1);
  assert.doesNotMatch(first.orders[0].prompt, /NUDGE \d OF 3/);
  const nudgedAt = (memory["2407"] as NudgedEntry).nudgedAt;
  const delivered = nudgeDelivered(nudgedAt, NOW + 5 * MIN);
  const later = NOW + 5 * MIN + STALL_INTERVAL_MS;
  const second = tickWith({ commit: null }, comments, { memory: { ...memory }, now: later, ledger: delivered });
  assert.equal(second.orders[0].release!.why, "stalled");
  assert.equal((memory["2407"] as NudgeCount).nudges, undefined, "no count is kept for a holder the counted path does not apply to");
});
