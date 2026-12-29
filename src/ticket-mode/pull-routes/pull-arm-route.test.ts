/**
 * A11-506: the board asks the arm bot for an approved, green, unheld pull request, after recording the person's decision, and refuses naming every unmet condition
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import type { PullRecord, PullRecordCheck, PullRecordReview } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { holdDecisions, releaseDecisions } from "../decisions/decisions-lock.ts";
import type { Hold } from "../merge-holds/decide.types.ts";
import { holdEndOf } from "../merge-holds/ends.ts";
import { mergeHoldsPath, readHolds, writeHolds } from "../merge-holds/store.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { REVIEWER_LOGIN } from "../reviewer-port/reviewer-port.ts";
import { sessionAnswersPath } from "../session-asks/session-answers.ts";
import type { ErrorBody, PullRouteDependencies } from "./index.types.ts";
import { pullArmRoute } from "./pull-arm-route.ts";
import type { ApprovalField, ArmBoardOptions, ArmCall, DisarmedBoardOptions, HeadingAnswer, StackedField, StillHeldField } from "./pull-arm-route.types.ts";

const NOW = new Date(2026, 11, 5, 12).getTime();
const REPOSITORY = "a11ign/lab";
const URL = `https://github.com/${REPOSITORY}/pull/7`;
const HEAD = "2".repeat(40);
const EARLIER = "1".repeat(40);
const DESCRIPTION = "## Problem\n\nStuck out of the queue.\n";
const NOTHING = "nothing was recorded or dispatched";
const ROUTE = "/api/pulls/arm";

const review = (over: Partial<PullRecordReview> = {}): PullRecordReview =>
  ({ author: REVIEWER_LOGIN, state: "APPROVED", at: "2026-12-05T10:00:00Z", commit: HEAD, body: "approved", url: `${URL}#r1`, ...over });
const check = (over: Partial<PullRecordCheck> = {}): PullRecordCheck => ({ name: "gate", status: "COMPLETED", conclusion: "SUCCESS", required: true, detailsUrl: null, ...over });

/** An approved, green, unheld, open pull request into main, at `HEAD`, with `over` laid on its record. */
const ready = (over: Partial<PullRecord> = {}): Partial<PullRecord> => ({
  merge: { mergeable: "mergeable", mergeState: "CLEAN", reviewDecision: "approved", armed: false, queued: false, queuePosition: null },
  reviews: [review()], checks: [check(), check({ name: "lint", conclusion: "FAILURE", required: false })], labels: ["enhancement"], ...over,
});

const ARM = { pull: "lab#7", key: "A11-1", confirm: true };

/** What `arm` answers while another write holds A11-1's Decisions, which are released after it. */
async function releasedAfter(arm: ArmCall): Promise<[number, unknown]> {
  try {
    return await arm();
  } finally {
    releaseDecisions("A11-1");
  }
}
const HEADING = "## Decisions (Fake Person, 2026-12-05)";

test("A11-506 dispatch: the decision is in the ticket's Decisions BEFORE the arm bot is asked, and the answer names the heading, the head, the path and the approval", async () => {
  const { host, held, arm } = board();
  const original = host.requestStackMerge;
  let atAsk = "";
  host.requestStackMerge = async (request) => { atAsk = await held(); return original(request); };
  assert.deepEqual(await arm(), [200, { url: URL, key: "A11-1", heading: HEADING, head: HEAD, stacked: false, approval: "head" }]);
  const decision = `Arm ${URL} at 2222222: approved (at its head), required checks green (gate), no hold: label. The arm bot (auto-arm.yml) is asked to arm it with auto-merge; atomaut never merges it.`;
  assert.ok(atAsk.endsWith(`${HEADING}\n\n* **Decision:** ${decision}\n`), `the decision was recorded before the ask:\n${atAsk}`);
  assert.equal(await held(), atAsk, "and nothing else was written");
  assert.deepEqual(host.stackMerges.requests, [{ repo: REPOSITORY, number: 7 }], "the arm bot is asked once, for this pull request");
  assert.deepEqual(host.calls, [`readPullRecord ${URL}`, `stackMergeFactsOf ${URL}`, `requestStackMerge ${REPOSITORY}#7`], "read, checked, then asked: nothing merges, closes or arms by itself");
  assert.deepEqual(host.armed, [], "the board arms nothing itself");
});

test("A11-506 dispatch: a stacked pull request is asked of the arm bot the same way, and the decision says it is merged with the stack merge", async () => {
  const { host, held, arm } = board();
  host.stackMerges.facts.set(URL, { stacked: true });
  const [status, answer] = await arm();
  assert.deepEqual([status, (answer as StackedField).stacked], [200, true]);
  assert.match(await held(), /The arm bot \(auto-arm\.yml\) is asked to merge it with the stack merge; atomaut never merges it\.\n$/);
  assert.deepEqual(host.stackMerges.requests, [{ repo: REPOSITORY, number: 7 }]);
});

test("A11-506 dispatch: an approval carried from an earlier commit with an equal patch (A11-482) is enough, and the decision names the commit it was given at", async () => {
  const reviews = [{ author: REVIEWER_LOGIN, state: "APPROVED", at: 1, commit: EARLIER }];
  const { held, arm } = board({ record: ready({ reviews: [review({ commit: EARLIER })] }), pull: { reviews, patchIds: { [EARLIER]: "p1", [HEAD]: "p1" } } });
  const [status, answer] = await arm();
  assert.deepEqual([status, (answer as ApprovalField).approval], [200, "equal-patch"]);
  assert.match(await held(), /approved \(at an equal patch, approved at 1111111\)/);
});

const mergeBlock = present(ready().merge, "the merge block of the ready pull request");
testEach("A11-506 refusal: each unmet condition is a 409 that names it, and nothing is recorded or dispatched", [
  { name: "closed", record: ready(), pull: { state: "closed" as const }, said: "it is closed" },
  { name: "base not the default branch", record: ready(), facts: { base: "admin/a11-505" }, said: "its base is admin/a11-505, not main: the arm bot arms only a pull request into the default branch" },
  { name: "review decision not approved", record: ready({ merge: { ...mergeBlock, reviewDecision: "review-required" } }), said: "its review decision is review-required, not approved" },
  { name: "no approval at the head or an equal patch", record: ready({ reviews: [review({ commit: EARLIER })] }), pull: { patchIds: { [EARLIER]: "p1", [HEAD]: "p2" }, reviews: [{ author: REVIEWER_LOGIN, state: "APPROVED", at: 1, commit: EARLIER }] },
    said: "no approval at its head 2222222 or at an equal patch" },
  { name: "the equal-patch read cannot answer", record: ready({ reviews: [] }), said: "no approval at its head 2222222 or at an equal patch (the equal-patch read could not answer)" },
  { name: "an approval its author since replaced with changes requested", record: ready({ reviews: [review(), review({ state: "CHANGES_REQUESTED", at: "2026-12-05T11:00:00Z" })] }),
    said: "no approval at its head 2222222 or at an equal patch (the equal-patch read could not answer)" },
  { name: "a required check red", record: ready({ checks: [check({ conclusion: "FAILURE" })] }), said: "required checks red: gate" },
  { name: "a required check pending", record: ready({ checks: [check({ status: "IN_PROGRESS", conclusion: null })] }), said: "required checks pending: gate" },
  { name: "no required check", record: ready({ checks: [check({ required: false })] }), said: "the host reports no required check at its head" },
  { name: "a hold: label", record: ready({ labels: ["hold:chairman", "enhancement"] }), said: "it is held by hold:chairman" },
  { name: "labels not reported in full (a plugin of 4.5, or a list cut short)", record: ready({ labels: undefined }), said: "this instance's code host does not report the pull request's labels in full (code host contract 4.6), so a hold cannot be ruled out" },
], async ({ record, pull = {}, facts, said }) => {
  const { host, held, arm } = board({ record, pull });
  if (facts !== undefined) host.stackMerges.facts.set(URL, facts);
  assert.deepEqual(await arm(), [409, { error: `refused: a11ign/lab#7 is not armed, because ${said}: ${NOTHING}` }]);
  assert.deepEqual([await held(), host.stackMerges.requests], [DESCRIPTION, []]);
});

test("A11-506 refusal: every unmet condition is named in the one refusal", async () => {
  const { host, held, arm } = board({ record: ready({ checks: [check({ conclusion: "FAILURE" }), check({ name: "e2e", status: "QUEUED", conclusion: null })], labels: ["hold:ceo"] }) });
  assert.deepEqual(await arm(), [409, { error: `refused: a11ign/lab#7 is not armed, because required checks red: gate; required checks pending: e2e; it is held by hold:ceo: ${NOTHING}` }]);
  assert.deepEqual([await held(), host.stackMerges.requests], [DESCRIPTION, []]);
});

const mergeBlockToMarkArmed = present(ready().merge, "the merge block of the ready pull request");
testEach("A11-506: a pull request already queued, merged or armed is answered as such, and nothing is recorded or dispatched", [
  { name: "queued", record: ready({ merge: { ...mergeBlockToMarkArmed, armed: true, queued: true } }), pull: {}, already: "queued" },
  { name: "merged", record: ready(), pull: { state: "merged" as const }, already: "merged" },
  { name: "armed", record: ready({ merge: { ...mergeBlockToMarkArmed, armed: true } }), pull: {}, already: "armed" },
], async ({ record, pull, already }) => {
  const { host, held, arm } = board({ record, pull });
  assert.deepEqual(await arm(), [200, { url: URL, key: "A11-1", already }]);
  assert.deepEqual([await held(), host.calls], [DESCRIPTION, [`readPullRecord ${URL}`]]);
});

test("A11-506: an arm without confirm: true, with a key that is none, or with a reference that names no pull request is a 400, and nothing is read", async () => {
  const { host, arm } = board();
  assert.deepEqual(await arm({ ...ARM, confirm: undefined }), [400, { error: "refused: arming a pull request needs confirm: true, so it is never done by a default or a guess" }]);
  const [keyStatus] = await arm({ ...ARM, key: "not a key" });
  assert.equal(keyStatus, 400);
  const [, pullAnswer] = await arm({ ...ARM, pull: "nope#7" });
  assert.match(String((pullAnswer as ErrorBody).error), /^no repository of the board is named nope/);
  assert.deepEqual(host.calls, []);
});

test("A11-506: a code host without the stack merge, or a tracker that cannot write text, is a 400 that names what is missing", async () => {
  const { deps } = board();
  const noStack = { ...deps, codeHost: { ...deps.codeHost, stackMergeFactsOf: undefined, requestStackMerge: undefined } };
  assert.deepEqual(await pullArmRoute(noStack, { method: "POST", path: ROUTE, body: ARM }), [400, { error: `this instance's code host cannot stackMergeFactsOf, requestStackMerge (code host contracts 1.16 and 4.4): ${NOTHING}` }]);
  const noWrite = { ...deps, source: { ...deps.source, updateTicketText: undefined } };
  assert.deepEqual(await pullArmRoute(noWrite, { method: "POST", path: ROUTE, body: ARM }), [400, { error: `this instance's tracker cannot edit a ticket's text, so the decision cannot be recorded: ${NOTHING}` }]);
});

test("A11-506: an unknown ticket is a 404, and an unreadable pull request or stack a 503, with nothing recorded or dispatched", async () => {
  const unknown = board();
  assert.deepEqual(await unknown.arm({ ...ARM, key: "A11-404" }), [404, { error: `the tracker has no ticket A11-404: ${NOTHING}` }]);
  assert.deepEqual(unknown.host.calls, [], "the pull request is not read for a ticket that is none");
  const unread = board({ record: "unreadable" });
  assert.deepEqual(await unread.arm(), [503, { error: `could not read a11ign/lab#7 from the code host: ${NOTHING}` }]);
  const noFacts = board();
  noFacts.host.stackMergeFactsOf = async () => null;
  assert.deepEqual(await noFacts.arm(), [503, { error: `could not read whether a11ign/lab#7 is stacked: ${NOTHING}` }]);
  for (const { held, host } of [unread, noFacts]) assert.deepEqual([await held(), host.stackMerges.requests], [DESCRIPTION, []]);
});

test("A11-506: an arm bot that cannot be asked is a 502 that says the decision was recorded", async () => {
  const { host, held, arm } = board();
  host.stackMerges.requestRefusal = "HTTP 404: workflow auto-arm.yml not found\nmore";
  assert.deepEqual(await arm(), [502, { error: `the decision was recorded in A11-1's Decisions under "${HEADING}", but the arm bot could not be asked: HTTP 404: workflow auto-arm.yml not found` }]);
  assert.match(await held(), /\* \*\*Decision:\*\* Arm https:\/\/github\.com\/a11ign\/lab\/pull\/7 at 2222222/);
});

test("A11-506: a ticket whose Decisions another write holds is a 409, and the arm bot is not asked", async () => {
  const { host, arm } = board();
  assert.ok(holdDecisions("A11-1"));
  const [status] = await releasedAfter(arm);
  assert.equal(status, 409);
  assert.deepEqual(host.stackMerges.requests, []);
});

test("A11-506: any other request is not this route's", async () => {
  const { deps } = board();
  assert.equal(await pullArmRoute(deps, { method: "GET", path: ROUTE, body: {} }), undefined);
  assert.equal(await pullArmRoute(deps, { method: "POST", path: "/api/pulls/close", body: {} }), undefined);
});

const BY_HAND = { who: null, at: "2026-12-05T11:00:00.000Z" };
const DISARMED: Hold = { key: "A11-2", since: NOW, forPerson: true, byHand: BY_HAND };
const HELD_LABELS = ["hold:board"];
const runOf = (phase: string, kind: string | null, over: Partial<Entry> = {}): Entry =>
  ({ ticket: { key: "A11-2" }, phase, review: [{ repo: "lab", url: URL }], ...(kind !== null && { outcome: { kind, prs: [{ repo: "lab", url: URL }], reason: "r" } }), ...over }) as unknown as Entry;

/** {@link board} over `record`, with a state directory holding `hold` for pull request 7, and a queue of `entries`; the arm over them. */
function disarmedBoard({ hold = DISARMED, record = ready({ labels: HELD_LABELS }), entries = [] }: DisarmedBoardOptions = {}) {
  const made = board({ record });
  const stateDirectory = temporaryDirectory("arm-hand-hold-");
  writeHolds(stateDirectory, { [URL]: hold });
  const dependencies = { ...made.deps, stateDir: stateDirectory, queue: () => ({ entries }) as unknown as Queue };
  const arm = async () => present(await pullArmRoute(dependencies, { method: "POST", path: ROUTE, body: ARM }), "the reply of the pull arm route");
  return { ...made, stateDir: stateDirectory, arm, holds: () => readHolds(stateDirectory) };
}

/** A fake tracker holding A11-1, a fake code host holding pull request 7 of `a11ign/lab` with `record` over it and `pull` over its seed, and the route over them. */
function board({ record = ready(), pull = {} }: ArmBoardOptions = {}) {
  const tracker = createFakeTracker([fakeTicket("A11-1", { description: DESCRIPTION })]);
  const host = createFakeCodeHost();
  host.seedPull(REPOSITORY, 7, { head: HEAD, record: record === "unreadable" ? null : record, ...pull });
  const dependencies: PullRouteDependencies = { source: tracker, now: () => NOW, codeHost: host, repositories: async () => [REPOSITORY, "a11ign/agent-org"] };
  const held = async (): Promise<string> => {
    const ticket = await tracker.read("A11-1");
    return ticket?.description ?? "";
  };
  const arm = async (body: Record<string, unknown> = ARM) => present(await pullArmRoute(dependencies, { method: "POST", path: ROUTE, body }), "the reply of the pull arm route");
  return { tracker, host, deps: dependencies, held, arm };
}

test("HEY-368: arm lifts a hand hold, after the decision and before the arm bot is asked", async () => {
  const { host, held, arm, holds, stateDir } = disarmedBoard();
  const original = host.requestStackMerge;
  let atAsk: unknown[] = [];
  host.requestStackMerge = async (request) => { atAsk = [[...host.queues.holds], holds()]; return original(request); };
  const [status] = await arm();
  assert.equal(status, 200);
  assert.deepEqual(atAsk, [[{ url: URL, on: false }], {}]);
  assert.match(await held(), /no hold: label but the hold:board disarm placed, which is lifted\./);
  assert.deepEqual(host.stackMerges.requests, [{ repo: REPOSITORY, number: 7 }]);
  assert.equal(await holdEndOf(stateDir, URL), NOW, "HEY-585: when the hold ended");
});

testEach("HEY-368: arm leaves a hand hold, and asks nothing, when a condition fails or something else holds it too", [
  { name: "a required check red", hold: DISARMED, record: ready({ labels: HELD_LABELS, checks: [check({ conclusion: "FAILURE" })] }), entries: [], said: "required checks red: gate" },
  { name: "another hold: label", hold: DISARMED, record: ready({ labels: ["hold:board", "hold:ceo"] }), entries: [], said: "it is held by hold:ceo" },
  { name: "a round", hold: { key: "A11-2", since: NOW, byHand: BY_HAND }, record: ready({ labels: HELD_LABELS }), entries: [runOf("running", null)], said: "it is held by hold:board (a round of A11-2 has not answered)" },
  { name: "a person", hold: { ...DISARMED, person: { by: "Dan", how: "draft" as const, at: "2026-12-05T10:00:00Z" } }, record: ready({ labels: HELD_LABELS }), entries: [],
    said: "it is held by hold:board (held by Dan (made a draft at 2026-12-05T10:00:00Z))" },
  { name: "the queue's three removals", hold: DISARMED, record: ready({ labels: HELD_LABELS }), entries: [runOf("finished", "ready-pr", { queueHeads: { [URL]: { head: HEAD, step: "held", removals: 3 } } } as Partial<Entry>)],
    said: "it is held by hold:board (the merge queue removed it three times, which a new push lifts)" },
], async ({ hold, record, entries, said }) => {
  const { host, held, arm, holds } = disarmedBoard({ hold, record, entries });
  assert.deepEqual(await arm(), [409, { error: `refused: a11ign/lab#7 is not armed, because ${said}: ${NOTHING}` }]);
  assert.deepEqual([await held(), host.queues.holds, host.stackMerges.requests, holds()], [DESCRIPTION, [], [], { [URL]: hold }]);
});

test("HEY-404: arm refuses a pull request a parked run's ask holds, one declared since the last pass included, and names the ask", async () => {
  const parked = runOf("running", null, { working: { reason: "r", at: 1, waits: [{ kind: "session", ask: "run the comparison" }] } } as Partial<Entry>);
  const { host, held, arm } = disarmedBoard({ hold: { key: "A11-2", since: NOW }, record: ready(), entries: [parked] });
  assert.deepEqual(await arm(), [409, { error: `refused: a11ign/lab#7 is not armed, because Kept out of the merge queue until A11-2's ask is answered: run the comparison: ${NOTHING}` }]);
  assert.deepEqual([await held(), host.stackMerges.requests], [DESCRIPTION, []]);
});

test("HEY-404: on a code host that cannot hold, a parked run's ask refuses nothing", async () => {
  const parked = runOf("running", null, { working: { reason: "r", at: 1, waits: [{ kind: "session", ask: "run the comparison" }] } } as Partial<Entry>);
  const { host, arm } = disarmedBoard({ hold: { key: "A11-2", since: NOW }, record: ready(), entries: [parked] });
  Reflect.deleteProperty(host, "holdFromQueue");
  const [armStatus] = await arm();
  assert.equal(armStatus, 200);
});

test("HEY-404: arm refuses, naming the file, when the session's answers cannot be read", async () => {
  const { stateDir, arm } = disarmedBoard({ hold: { key: "A11-2", since: NOW }, record: ready() });
  writeFileSync(sessionAnswersPath(stateDir), "not json");
  const [status, body] = await arm();
  assert.equal(status, 409);
  assert.ok((body as ErrorBody).error.includes(`${sessionAnswersPath(stateDir)} cannot be read`), JSON.stringify(body));
});

test("HEY-368: a lift the host refuses is a 502 that says the decision was recorded and the pull request is still held", async () => {
  const { host, arm, holds, stateDir } = disarmedBoard();
  host.queues.holdRefusal = "HTTP 403\nmore";
  assert.deepEqual(await arm(), [502, { error: `the decision was recorded in A11-1's Decisions under "${HEADING}", but a11ign/lab#7 is still held: HTTP 403` }]);
  assert.deepEqual([host.stackMerges.requests, holds()], [[], { [URL]: DISARMED }]);
  assert.equal(await holdEndOf(stateDir, URL), undefined, "HEY-585: no end of a hold that is still on");
});

test("HEY-368: arm on a pull request still queued under a hand hold ends the hold, so arm recovers a disarm the host refused", async () => {
  const heldMergeBlock = present(ready().merge, "the merge block of the ready pull request");
  const { host, held, arm, holds } = disarmedBoard({ record: ready({ merge: { ...heldMergeBlock, armed: true, queued: true }, labels: HELD_LABELS }) });
  assert.deepEqual(await arm(), [200, { url: URL, key: "A11-1", already: "queued", handHoldEnded: true }]);
  assert.deepEqual([host.queues.holds, holds(), await held()], [[{ url: URL, on: false }], {}, DESCRIPTION]);
});

test("HEY-368: a push since the queue's three removals has lifted that hold, though the card under the hand hold still says held", async () => {
  const entries = [runOf("finished", "ready-pr", { queueHeads: { [URL]: { head: EARLIER, step: "held", removals: 3 } } } as Partial<Entry>)];
  const { host, arm, holds } = disarmedBoard({ hold: { ...DISARMED, key: "A11-2" }, entries });
  const [status] = await arm();
  assert.equal(status, 200);
  assert.deepEqual([host.queues.holds, holds()], [[{ url: URL, on: false }], {}]);
});

const EMPTY_QUEUE = (): Queue => ({ entries: [] }) as unknown as Queue;

testEach("HEY-368: a hold that changes while arm writes the decision is not lifted", [
  { name: "a person drafts it", change: { person: { by: "Dan", how: "draft" as const, at: "2026-12-05T11:30:00Z" } }, said: "held by Dan (made a draft at 2026-12-05T11:30:00Z)" },
  { name: "it is disarmed again", change: { byHand: { who: null, at: "2026-12-05T11:45:00.000Z" } }, said: "its hold changed while the decision was written" },
], async ({ change, said }) => {
  const { host, deps, stateDir, holds } = disarmedBoard();
  const write = present(deps.source.updateTicketText, "the ticket text writer of the source").bind(deps.source);
  const source = { ...deps.source, read: deps.source.read.bind(deps.source), updateTicketText: async (...arguments_: Parameters<typeof write>) => { writeHolds(stateDir, { [URL]: { ...DISARMED, ...change } }); return write(...arguments_); } };
  const [status, answer] = present(await pullArmRoute({ ...deps, source, stateDir, queue: EMPTY_QUEUE }, { method: "POST", path: ROUTE, body: ARM }), "the reply of the pull arm route");
  assert.deepEqual([status, (answer as ErrorBody).error.endsWith(`is still held: ${said}`)], [502, true]);
  assert.deepEqual([host.queues.holds, host.stackMerges.requests, holds()], [[], [], { [URL]: { ...DISARMED, ...change } }]);
});

test("HEY-368: a disarm made while arm lifts the label keeps its record, marked for the sweep to hold it again", async () => {
  const { host, arm, holds, stateDir } = disarmedBoard();
  const again: Hold = { ...DISARMED, byHand: { who: null, at: "2026-12-05T11:45:00.000Z" } };
  const original = host.holdFromQueue;
  host.holdFromQueue = async (url, on) => { writeHolds(stateDir, { [URL]: again }); return original(url, on); };
  await arm();
  assert.deepEqual(holds(), { [URL]: { ...again, refused: true } });
});

test("HEY-368: a record that goes while arm lifts the label is not written back", async () => {
  const { host, arm, holds, stateDir } = disarmedBoard();
  const original = host.holdFromQueue;
  host.holdFromQueue = async (url, on) => { writeHolds(stateDir, {}); return original(url, on); };
  await arm();
  assert.deepEqual(holds(), {});
});

const UNAPPROVED_WORDS = "no approval at its head 2222222 or at an equal patch (the equal-patch read could not answer)";
const unapproved = (over: Partial<PullRecord> = {}): Partial<PullRecord> => ready({ labels: HELD_LABELS, reviews: [], ...over });
const redOf = (name: string): PullRecordCheck => check({ name, conclusion: "FAILURE" });
const ENDED = { url: URL, key: "A11-1", heading: HEADING, head: HEAD, handHoldEnded: true, waitsFor: UNAPPROVED_WORDS, stillHeld: null };

const mergeBlockToRequestChangesOn = present(ready().merge, "the merge block of the ready pull request");
testEach("HEY-468: arm on a head not approved ends the hand hold, records it, and asks the arm bot for nothing", [
  { name: "green", record: unapproved(), waitsFor: UNAPPROVED_WORDS },
  { name: "changes requested", record: unapproved({ merge: { ...mergeBlockToRequestChangesOn, reviewDecision: "changes-requested" }, reviews: [review({ state: "CHANGES_REQUESTED" })] }),
    waitsFor: `its review decision is changes-requested, not approved, and ${UNAPPROVED_WORDS}` },
  { name: "checks red", record: unapproved({ checks: [redOf("ts")] }), waitsFor: UNAPPROVED_WORDS },
  { name: "checks pending", record: unapproved({ checks: [check({ status: "QUEUED", conclusion: null })] }), waitsFor: UNAPPROVED_WORDS },
], async ({ record, waitsFor }) => {
  const { host, held, arm, holds } = disarmedBoard({ record });
  assert.deepEqual(await arm(), [200, { ...ENDED, waitsFor }]);
  assert.deepEqual([host.queues.holds, holds(), host.stackMerges.requests], [[{ url: URL, on: false }], {}, []]);
  const decision = `End the hold disarm placed on ${URL} at 2222222: it is not approved, because ${waitsFor}. The arm bot (auto-arm.yml) is not asked now; it arms it once it is approved and green.`;
  const written = await held();
  assert.ok(written.endsWith(`* **Decision:** ${decision}\n`), written);
});

test("HEY-468: the decision that ends a hand hold before approval is record-only, as an arm's is", async () => {
  const { deps, stateDir } = disarmedBoard({ record: unapproved() });
  const recorded: string[] = [];
  await pullArmRoute({ ...deps, recorded: (key) => { recorded.push(key); }, stateDir, queue: EMPTY_QUEUE }, { method: "POST", path: ROUTE, body: ARM });
  assert.deepEqual(recorded, ["A11-1"]);
});

test("HEY-468: beside a review's hold, arm on a head not approved drops only the hand hold and names what still holds it", async () => {
  const reviewHold = { head: HEAD, by: REVIEWER_LOGIN };
  const { host, arm, holds } = disarmedBoard({ hold: { ...DISARMED, review: reviewHold }, record: unapproved() });
  const [status, answer] = await arm();
  assert.deepEqual([status, answer], [200, { ...ENDED, stillHeld: `it is held by hold:board (Taken out of the merge queue: ${REVIEWER_LOGIN} asked for changes at 2222222. It goes back in once a review approves)` }]);
  assert.deepEqual([host.queues.holds, holds(), host.stackMerges.requests], [[], { [URL]: { key: "A11-2", since: NOW, forPerson: true, review: reviewHold } }, []]);
});

test("HEY-468: an ask already on the record is named once", async () => {
  const parked = runOf("running", null, { working: { reason: "r", at: 1, waits: [{ kind: "session", ask: "run the comparison" }] } } as Partial<Entry>);
  const { arm } = disarmedBoard({ hold: { ...DISARMED, ask: { text: "run the comparison", at: NOW } }, record: unapproved(), entries: [parked] });
  const [, answer] = await arm();
  assert.equal((answer as StillHeldField).stillHeld.split("run the comparison").length, 2);
});

test("HEY-468: another hold: label stays and is named, and the hand hold's own label is lifted", async () => {
  const { host, arm, holds } = disarmedBoard({ record: unapproved({ labels: ["hold:board", "hold:ceo"] }) });
  assert.deepEqual(await arm(), [200, { ...ENDED, stillHeld: "it is held by hold:ceo" }]);
  assert.deepEqual([host.queues.holds, holds()], [[{ url: URL, on: false }], {}]);
});

test("HEY-468: arm on a head not approved refuses, with nothing written, when the session's answers cannot be read", async () => {
  const { stateDir, held, arm, holds } = disarmedBoard({ record: unapproved() });
  writeFileSync(sessionAnswersPath(stateDir), "not json");
  const [status, body] = await arm();
  assert.equal(status, 409);
  assert.ok((body as ErrorBody).error.includes(`${sessionAnswersPath(stateDir)} cannot be read`), JSON.stringify(body));
  assert.deepEqual([await held(), holds()], [DESCRIPTION, { [URL]: DISARMED }]);
});

test("HEY-468: an ask not yet on the record keeps the label, and is named", async () => {
  const parked = runOf("running", null, { working: { reason: "r", at: 1, waits: [{ kind: "session", ask: "run the comparison" }] } } as Partial<Entry>);
  const { host, arm, holds } = disarmedBoard({ record: unapproved(), entries: [parked] });
  const [status, answer] = await arm();
  assert.equal(status, 200);
  assert.match((answer as StillHeldField).stillHeld, /ask is answered: run the comparison/);
  const { byHand } = holds()[URL];
  assert.deepEqual([host.queues.holds, byHand], [[], undefined]);
});

testEach("HEY-468: a pull request that is closed, has another base or unreported labels is refused under a hand hold, with nothing changed", [
  { name: "closed", record: unapproved(), pull: "closed" as const, facts: undefined, said: "it is closed" },
  { name: "another base", record: unapproved(), pull: undefined, facts: { base: "admin/a11-505" }, said: "its base is admin/a11-505, not main: the arm bot arms only a pull request into the default branch" },
  { name: "labels not reported", record: unapproved({ labels: undefined }), pull: undefined, facts: undefined, said: "this instance's code host does not report the pull request's labels in full (code host contract 4.6), so a hold cannot be ruled out" },
], async ({ record, pull, facts, said }) => {
  const { host, held, arm, holds } = disarmedBoard({ record });
  if (pull !== undefined) present(host.pullAt(URL), "the pull request at the url").record = { ...present(host.pullAt(URL), "the pull request at the url").record, state: pull };
  if (facts !== undefined) host.stackMerges.facts.set(URL, facts);
  assert.deepEqual(await arm(), [409, { error: `refused: a11ign/lab#7 is not armed, because ${said}: ${NOTHING}` }]);
  assert.deepEqual([await held(), host.queues.holds, holds()], [DESCRIPTION, [], { [URL]: DISARMED }]);
});

testEach("HEY-468: a hand hold that cannot be ended before approval is a 502 that says the decision was recorded", [
  { name: "disarmed again while it was written", again: true, said: "its hold changed while the decision was written" },
  { name: "the host refuses the lift", again: false, said: "HTTP 403" },
], async ({ again, said }) => {
  const { host, deps, stateDir, holds } = disarmedBoard({ record: unapproved() });
  const newer: Hold = { ...DISARMED, byHand: { who: null, at: "2026-12-05T11:45:00.000Z" } };
  host.queues.holdRefusal = "HTTP 403";
  const write = present(deps.source.updateTicketText, "the ticket text writer of the source").bind(deps.source);
  const source = { ...deps.source, read: deps.source.read.bind(deps.source), updateTicketText: async (...arguments_: Parameters<typeof write>) => { if (again) writeHolds(stateDir, { [URL]: newer }); return write(...arguments_); } };
  const answer = await pullArmRoute({ ...deps, source, stateDir, queue: EMPTY_QUEUE }, { method: "POST", path: ROUTE, body: ARM });
  assert.deepEqual(answer, [502, { error: `the decision was recorded in A11-1's Decisions under "${HEADING}", but a11ign/lab#7 is still held: ${said}` }]);
  assert.deepEqual([host.stackMerges.requests, holds()], [[], { [URL]: again ? newer : DISARMED }]);
});

const HOLD_RED = [redOf("deliberateRefusals"), redOf("gate"), check({ name: "ts" })];

test("HEY-468: an approved head whose red checks are the hold's alone has the hold ended and the arm bot asked once", async () => {
  const { host, held, arm, holds } = disarmedBoard({ record: ready({ labels: HELD_LABELS, checks: HOLD_RED }) });
  const [status] = await arm();
  assert.equal(status, 200);
  assert.deepEqual([host.queues.holds, holds(), host.stackMerges.requests], [[{ url: URL, on: false }], {}, [{ repo: REPOSITORY, number: 7 }]]);
  assert.match(await held(), /required checks not green under the hold disarm placed \(deliberateRefusals, gate\), no hold: label but/);
});

const inRun = (name: string, run: number, over: Partial<PullRecordCheck> = {}): PullRecordCheck =>
  check({ name, conclusion: "FAILURE", detailsUrl: `https://github.com/${REPOSITORY}/actions/runs/${run}/job/1`, ...over });

test("HEY-468: a red check of another workflow that is not required does not refuse an approved head under the hold", async () => {
  const { host, arm } = disarmedBoard({ record: ready({ labels: HELD_LABELS, checks: [inRun("deliberateRefusals", 1), inRun("gate", 1), inRun("advisory", 2, { required: false })] }) });
  const [status] = await arm();
  assert.deepEqual([status, host.stackMerges.requests.length], [200, 1]);
});

testEach("HEY-468: an approved head with red checks the hold does not explain is refused", [
  { name: "another required check red too", checks: [...HOLD_RED, redOf("lint")], said: "required checks red: deliberateRefusals, gate, lint" },
  { name: "a check gate needs failed in its run", checks: [inRun("deliberateRefusals", 1), inRun("gate", 1), inRun("suite", 1, { required: false })], said: "required checks red: deliberateRefusals, gate" },
  { name: "no required check reported yet", checks: [inRun("deliberateRefusals", 1, { required: false, status: "IN_PROGRESS", conclusion: null })], said: "the host reports no required check at its head" },
  { name: "another required check still running", checks: [...HOLD_RED, check({ name: "e2e", status: "QUEUED", conclusion: null })], said: "required checks red: deliberateRefusals, gate; required checks pending: e2e" },
  { name: "a red gate with no deliberateRefusals", checks: [redOf("gate")], said: "required checks red: gate" },
], async ({ checks, said }) => {
  const { host, arm, holds } = disarmedBoard({ record: ready({ labels: HELD_LABELS, checks }) });
  assert.deepEqual(await arm(), [409, { error: `refused: a11ign/lab#7 is not armed, because ${said}: ${NOTHING}` }]);
  assert.deepEqual([host.queues.holds, holds()], [[], { [URL]: DISARMED }]);
});

test("HEY-468: with no hand hold, a red deliberateRefusals and gate still refuse", async () => {
  const { arm } = board({ record: ready({ checks: HOLD_RED }) });
  assert.deepEqual(await arm(), [409, { error: `refused: a11ign/lab#7 is not armed, because required checks red: deliberateRefusals, gate: ${NOTHING}` }]);
});

test("HEY-468: the decision of an arm under the hold names a required check still pending, and does not call it green", async () => {
  const pending = check({ status: "QUEUED", conclusion: null });
  const { held, arm } = disarmedBoard({ record: ready({ labels: HELD_LABELS, checks: [redOf("deliberateRefusals"), pending] }) });
  await arm();
  assert.match(await held(), /required checks not green under the hold disarm placed \(deliberateRefusals, gate\)/);
});

test("HEY-468: the decision that ends a hand hold before approval is headed by who asked", async () => {
  const { deps, stateDir } = disarmedBoard({ record: unapproved() });
  const [, answer] = present(await pullArmRoute({ ...deps, stateDir, queue: EMPTY_QUEUE }, { method: "POST", path: ROUTE, body: { ...ARM, who: "Dan" } }), "the reply of the pull arm route");
  assert.match((answer as HeadingAnswer).heading, /^## Decisions \(Dan, /);
});

test("HEY-468: a ticket whose Decisions another write holds keeps the hand hold on an unapproved head", async () => {
  const { host, arm, holds } = disarmedBoard({ record: unapproved() });
  assert.ok(holdDecisions("A11-1"));
  const [status] = await releasedAfter(arm);
  assert.deepEqual([status, host.queues.holds, holds()], [409, [], { [URL]: DISARMED }]);
});

test("HEY-468: a record of holds that cannot be read once the decision is written is a 502, and nothing is lifted", async () => {
  const { host, deps, stateDir } = disarmedBoard({ record: unapproved() });
  const write = present(deps.source.updateTicketText, "the ticket text writer of the source").bind(deps.source);
  const source = { ...deps.source, read: deps.source.read.bind(deps.source), updateTicketText: async (...arguments_: Parameters<typeof write>) => { writeFileSync(mergeHoldsPath(stateDir), "not json"); return write(...arguments_); } };
  const answer = await pullArmRoute({ ...deps, source, stateDir, queue: EMPTY_QUEUE }, { method: "POST", path: ROUTE, body: ARM });
  assert.deepEqual(answer, [502, { error: `the decision was recorded in A11-1's Decisions under "${HEADING}", but a11ign/lab#7 is still held: the record of held pull requests cannot be read` }]);
  assert.deepEqual(host.queues.holds, []);
});

test("HEY-468: the queue's three removals of this head still hold an unapproved one, and are named", async () => {
  const entries = [runOf("finished", "ready-pr", { queueHeads: { [URL]: { head: HEAD, step: "held", removals: 3 } } } as Partial<Entry>)];
  const { host, arm, holds } = disarmedBoard({ record: unapproved(), entries });
  const [, answer] = await arm();
  assert.equal((answer as StillHeldField).stillHeld, "it is held by hold:board (the merge queue removed it three times, which a new push lifts)");
  const { byHand } = holds()[URL];
  assert.deepEqual([host.queues.holds, byHand], [[], undefined]);
});

test("HEY-585: a hand hold that ends beside another reason for the label records no end", async () => {
  const { arm, stateDir, holds } = disarmedBoard({ hold: { ...DISARMED, review: { head: HEAD, by: "r" } } as Hold, record: ready({ labels: HELD_LABELS, reviews: [] }) });
  await arm();
  assert.equal(holds()[URL]?.byHand, undefined);
  assert.equal(await holdEndOf(stateDir, URL), undefined);
});
