/**
 * HEY-368: the board takes a pull request out of the merge queue and holds it there, or refuses with nothing written
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import type { Hold, Holds } from "../merge-holds/decide.types.ts";
import { mergeHoldsPath, readHolds, writeHolds } from "../merge-holds/store.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { REVIEWER_LOGIN } from "../reviewer-port/reviewer-port.ts";
import type { ErrorBody } from "./index.types.ts";
import { pullDisarmRoute } from "./pull-disarm-route.ts";
import type { ApprovedField, Coverage, PullDisarmDependencies, Refusal, WhyField, World } from "./pull-disarm-route.types.ts";

const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const URL = "https://github.com/a11ign/lab/pull/7";
const HEAD = "2".repeat(40);
const DESCRIPTION = "## Problem\n\nStuck.\n";
const ROUTE = "/api/pulls/disarm";
const DISARM = { pull: "lab#7", confirm: true };
const CHECKS = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS", required: true, detailsUrl: null }];
const BY_HAND = { who: null, at: "2026-12-05T11:00:00.000Z" };
const HAND: Hold = { key: "a11ign/lab#7", since: 1, forPerson: true, byHand: BY_HAND };

const merge = (over: Partial<PullRecord["merge"]> = {}): PullRecord["merge"] =>
  ({ mergeable: "mergeable", mergeState: "CLEAN", reviewDecision: "approved", armed: true, queued: true, queuePosition: 3, ...over });
const QUEUED: Partial<PullRecord> = { merge: merge(), checks: CHECKS, labels: [] };
const OUT: Partial<PullRecord> = { merge: merge({ armed: false, queued: false }), checks: CHECKS, labels: ["hold:board"] };
const RUN = { ticket: { key: "A11-1" }, phase: "finished", review: [{ repo: "lab", url: URL }] } as unknown as Entry;

/** A code host holding pull request 7 (`record` over it and `pull` over its seed), queued third by default, a tracker holding A11-1, a state directory with `holds`, a queue of `entries`, and the route over them. */
function board({ record = QUEUED, pull = {}, entries = [], holds }: World = {}) {
  const tracker = createFakeTracker([fakeTicket("A11-1", { description: DESCRIPTION })]);
  const host = createFakeCodeHost();
  host.seedPull("a11ign/lab", 7, { head: HEAD, record: record === "unreadable" ? null : record, ...pull });
  const stateDirectory = temporaryDirectory("disarm-");
  if (holds !== undefined) writeHolds(stateDirectory, holds);
  const dependencies: PullDisarmDependencies = { source: tracker, now: () => NOW, codeHost: host, repositories: async () => ["a11ign/lab"], stateDir: stateDirectory, queue: () => ({ entries }) as unknown as Queue };
  const disarm = async (body: Record<string, unknown> = DISARM) => present(await pullDisarmRoute(dependencies, { method: "POST", path: ROUTE, body }), "the answer to the disarm request");
  const disarmWith = async (over: Partial<PullDisarmDependencies>, body: Record<string, unknown>) => present(await pullDisarmRoute({ ...dependencies, ...over }, { method: "POST", path: ROUTE, body }), "the answer to the overridden disarm request");
  const held = async (): Promise<string> => {
    const ticket = await tracker.read("A11-1");
    return ticket?.description ?? "";
  };
  return { tracker, host, deps: dependencies, stateDir: stateDirectory, disarm, disarmWith, held };
}

const errorOf = ([status, answer]: [number, unknown]): [number, string] => [status, (answer as ErrorBody).error];

test("HEY-368: a queued pull request is recorded as held, then held on the code host, and the answer says its place and checks before", async () => {
  const { host, stateDir, disarm } = board();
  const original = host.holdFromQueue;
  let atCall: Holds = {};
  host.holdFromQueue = async (url, on) => { atCall = readHolds(stateDir); return original(url, on); };
  assert.deepEqual(await disarm({ ...DISARM, who: "Dan" }), [200, { url: URL, head: HEAD, queued: true, armed: true, place: 3, checks: CHECKS, why: null, approved: null }]);
  const recorded = { [URL]: { key: "a11ign/lab#7", since: NOW, forPerson: true, byHand: { who: "Dan", at: "2026-12-05T12:00:00.000Z" } } };
  assert.deepEqual([atCall, readHolds(stateDir)], [recorded, recorded], "the record stands before the call");
  assert.deepEqual(host.queues.holds, [{ url: URL, on: true }]);
});

test("HEY-368: a run's pull request is taken out with why, which is recorded in the run's Decisions after the dequeue", async () => {
  const { host, disarm, held } = board({ entries: [RUN] });
  const original = host.holdFromQueue;
  let atCall = "";
  host.holdFromQueue = async (url, on) => { atCall = await held(); return original(url, on); };
  const [status, answer] = await disarm({ ...DISARM, why: "to push a correction" });
  assert.deepEqual([status, (answer as WhyField).why], [200, { key: "A11-1", heading: "## Decisions (Fake Person, 2026-12-05)" }]);
  assert.equal(atCall, DESCRIPTION, "the tracker never delays the dequeue");
  assert.match(await held(), /\* \*\*Decision:\*\* Take https:\/\/github\.com\/a11ign\/lab\/pull\/7 out of the merge queue at 2222222, and leave it held until it is armed again with arm: to push a correction/);
});

test("HEY-368: a reason that cannot be recorded is said, and the pull request is still taken out", async () => {
  const { host, deps, disarmWith } = board({ entries: [RUN] });
  const [status, answer] = await disarmWith({ source: { ...deps.source, updateTicketText: undefined } }, { ...DISARM, why: "x" });
  assert.deepEqual([status, (answer as WhyField).why], [200, { key: "A11-1", notRecorded: "this tracker cannot edit A11-1's text, so the decision cannot be recorded" }]);
  assert.deepEqual(host.queues.holds, [{ url: URL, on: true }]);
});

test("HEY-368: one armed and not yet queued is disarmed too", async () => {
  const { host, disarm } = board({ record: { ...QUEUED, merge: merge({ queued: false, queuePosition: null }) } });
  const [status, answer] = await disarm();
  assert.deepEqual([status, answer], [200, { url: URL, head: HEAD, queued: false, armed: true, place: null, checks: CHECKS, why: null, approved: null }]);
  assert.deepEqual(host.queues.holds, [{ url: URL, on: true }]);
});

test("HEY-368: one already disarmed by hand, whose hold is whole, is left as it is", async () => {
  const { host, stateDir, disarm } = board({ record: OUT, holds: { [URL]: HAND }, entries: [RUN] });
  assert.deepEqual(await disarm(), [200, { url: URL, already: true }]);
  assert.deepEqual([host.queues.holds, readHolds(stateDir)], [[], { [URL]: HAND }]);
});

testEach("HEY-368: a hand hold on record that is not whole is made again", [
  { name: "queued again", record: { ...OUT, merge: merge() }, hold: HAND },
  { name: "the label gone", record: { ...OUT, labels: [] }, hold: HAND },
  { name: "the host refused it", record: OUT, hold: { ...HAND, refused: true as const, why: "no" } },
], async ({ record, hold }) => {
  const { host, stateDir, disarm } = board({ record, holds: { [URL]: hold } });
  const [status] = await disarm();
  assert.equal(status, 200);
  assert.deepEqual(host.queues.holds, [{ url: URL, on: true }]);
  assert.deepEqual(Object.keys(readHolds(stateDir)[URL]).toSorted(compareCodeUnits), ["byHand", "forPerson", "key", "since"]);
});

test("HEY-368: a round's record keeps its fields and gains byHand", async () => {
  const { stateDir, disarm } = board({ holds: { [URL]: { key: "A11-1", since: 1 } } });
  await disarm();
  assert.deepEqual(readHolds(stateDir)[URL], { key: "A11-1", since: 1, byHand: { who: null, at: "2026-12-05T12:00:00.000Z" } });
});

testEach<Refusal>("HEY-368 refusal: nothing is held and the record is unchanged", [
  { name: "no confirm", body: { pull: "lab#7" }, status: 400, said: /needs confirm: true/ },
  { name: "a bad pull", body: { pull: "nope", confirm: true }, status: 400, said: /^pull must be/ },
  { name: "an empty why", body: { ...DISARM, why: " " }, status: 400, said: /^why must be a non-empty string$/ },
  { name: "a why that is no text", body: { ...DISARM, why: 3 }, status: 400, said: /^why must be a non-empty string$/ },
  { name: "a who that is no text", body: { ...DISARM, who: 3 }, status: 400, said: /^who is one line/ },
  { name: "merged", pull: { state: "merged" }, status: 409, said: /^refused: a11ign\/lab#7 is merged: nothing was done$/ },
  { name: "closed", pull: { state: "closed" }, status: 409, said: /^refused: a11ign\/lab#7 is closed/ },
  { name: "neither queued nor armed", record: { ...QUEUED, merge: merge({ armed: false, queued: false }) }, status: 409, said: /neither in the merge queue nor armed/ },
  { name: "a run's, with no why", entries: [RUN], status: 409, said: /belongs to the run of A11-1: say why .* as why/ },
  { name: "unreadable", record: "unreadable" as const, status: 503, said: /^could not read a11ign\/lab#7 from the code host: nothing was done$/ },
], async ({ body, status, said, ...world }) => {
  const { host, stateDir, disarm, held } = board({ ...world, holds: {} });
  const [got, error] = errorOf(await disarm(body));
  assert.equal(got, status);
  assert.match(error, said);
  assert.deepEqual([host.queues.holds, readHolds(stateDir), await held()], [[], {}, DESCRIPTION]);
});

testEach("HEY-368 refusal: a code host without an operation is a 400", [{ name: "readPullRecord" as const }, { name: "holdFromQueue" as const }], async ({ name }) => {
  const { host, deps, disarmWith } = board();
  const [status, error] = errorOf(await disarmWith({ codeHost: { ...deps.codeHost, [name]: undefined } }, DISARM));
  assert.deepEqual([status, error.includes(`cannot ${name}`), host.queues.holds], [400, true, []]);
});

testEach("HEY-368 refusal: a board with no state directory or queue is a 501", [{ name: "stateDir" as const }, { name: "queue" as const }], async ({ name }) => {
  const { host, disarmWith } = board();
  const [got] = await disarmWith({ [name]: undefined }, DISARM);
  assert.deepEqual([got, host.queues.holds], [501, []]);
});

test("HEY-368 refusal: a record of holds that cannot be read is a 503, and nothing is done", async () => {
  const { host, stateDir, disarm } = board({ holds: {} });
  writeFileSync(mergeHoldsPath(stateDir), "not json");
  const [status, error] = errorOf(await disarm());
  assert.equal(status, 503);
  assert.match(error, /^could not read merge-holds\.json .*: nothing was done$/);
  assert.deepEqual(host.queues.holds, []);
});

testEach("HEY-368 refusal: a host that does not take the hold is a 502 with its sentence, and the record stays", [
  { name: "it throws", over: { holdFromQueue: async () => { throw new Error("HTTP 403: no access\nmore"); } }, said: "HTTP 403: no access" },
  { name: "the read back differs", over: { holdFromQueue: async () => false }, said: "it is not so on the read back" },
], async ({ over, said }) => {
  const { deps, stateDir, disarmWith } = board();
  assert.deepEqual(await disarmWith({ codeHost: { ...deps.codeHost, ...over } }, DISARM), [502, { error: `the code host did not take a11ign/lab#7 out of the merge queue: ${said}. The board records it as held and asks again on its next pass: disarm again to make the hold now, or arm to end it` }]);
  const { refused, why } = readHolds(stateDir)[URL];
  assert.deepEqual([refused, why], [true, said]);
});

test("HEY-368 refusal: one that merged while being taken out is said to have merged, its record dropped and the label lifted", async () => {
  const { host, stateDir, disarm, held } = board({ entries: [RUN] });
  const original = host.holdFromQueue;
  host.holdFromQueue = async (url, on) => {
    const done = await original(url, on);
    present(host.pullAt(url), "the pull request at the url").state = "merged";
    return done;
  };
  assert.deepEqual(await disarm({ ...DISARM, why: "x" }), [409, { error: "refused: a11ign/lab#7 merged before it could be taken out of the merge queue" }]);
  assert.deepEqual([host.queues.holds, readHolds(stateDir), await held()], [[{ url: URL, on: true }, { url: URL, on: false }], {}, DESCRIPTION]);
});

test("HEY-368: any other request is not this route's", async () => {
  const { deps } = board();
  assert.equal(await pullDisarmRoute(deps, { method: "GET", path: ROUTE, body: {} }), undefined);
  assert.equal(await pullDisarmRoute(deps, { method: "POST", path: "/api/pulls/arm", body: {} }), undefined);
});

const EARLIER = "1".repeat(40);
const approvalAt = (commit: string) => ({ author: REVIEWER_LOGIN, state: "APPROVED", at: "2026-12-05T10:00:00Z", commit, body: "", url: `${URL}#r1` });
const carried = (headPatch: string) => ({ reviews: [{ author: REVIEWER_LOGIN, state: "APPROVED", at: 1, commit: EARLIER }], patchIds: { [EARLIER]: "p1", [HEAD]: headPatch } });

testEach<Coverage>("HEY-468: disarm says whether an approval covers the head", [
  { name: "at the head", reviews: [approvalAt(HEAD)], pull: {}, approved: true },
  { name: "at an equal patch", reviews: [approvalAt(EARLIER)], pull: carried("p1"), approved: true },
  { name: "none, though the review decision is approved", reviews: [approvalAt(EARLIER)], pull: carried("p2"), approved: false },
  { name: "the read cannot answer", reviews: [], pull: {}, approved: null },
], async ({ reviews, pull, approved }) => {
  const { disarm } = board({ record: { ...QUEUED, reviews }, pull });
  const [status, answer] = await disarm();
  assert.deepEqual([status, (answer as ApprovedField).approved], [200, approved]);
});

test("HEY-468: the hold is on the host before the equal-patch read is made", async () => {
  const { host, disarm } = board({ record: { ...QUEUED, reviews: [approvalAt(EARLIER)] }, pull: carried("p2") });
  const original = host.readEqualPatchApproval;
  let atRead: unknown[] = [];
  host.readEqualPatchApproval = async (...arguments_) => { atRead = [...host.queues.holds]; return original(...arguments_); };
  await disarm();
  assert.deepEqual(atRead, [{ url: URL, on: true }]);
});
