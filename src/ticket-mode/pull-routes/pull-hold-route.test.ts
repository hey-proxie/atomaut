/**
 * HEY-561: the owner holds a ticket's pull request on purpose and releases it: the release makes it ready, ends the hold, says so, asks the arm bot when it is approved and starts the review.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { Hold } from "../merge-holds/decide.types.ts";
import { holdEndOf } from "../merge-holds/ends.ts";
import type { PersonHoldRead } from "../merge-holds/person-read.types.ts";
import { readHolds, writeHolds } from "../merge-holds/store.ts";
import { HandReviewRefusalError } from "../pool-reviewers/pool-review-by-hand/hand-refusal.ts";
import { readHeldPulls } from "../pull-opening/held-pulls.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { releasedAt } from "../queue-mends/releases.ts";
import type { ErrorBody } from "./index.types.ts";
import type { World } from "./pull-hold-route.test.types.ts";
import { pullHoldRoute } from "./pull-hold-route.ts";
import type { PullHoldDependencies, Released } from "./pull-hold-route.types.ts";

const URL = "https://github.com/a11ign/lab/pull/7";
const HEAD = "2".repeat(40);
const NOW = Date.parse("2026-12-29T12:00:00.000Z");
const PURPOSE = { reason: "the migration", who: "the owner", at: "2026-12-29T11:00:00.000Z" };
const HELD: Hold = { key: "A11-1", since: 1, forPerson: true, onPurpose: PURPOSE };
const RUN = { ticket: { key: "A11-1" }, phase: "finished", review: [{ repo: "lab", url: URL }] } as unknown as Entry;
const APPROVED: Partial<PullRecord> = {
  head: HEAD, draft: true, holdEvents: [], reviews: [{ author: "reviewer", state: "APPROVED", at: "2026-12-29T10:00:00Z", commit: HEAD, body: "", url: `${URL}#r1` }],
  merge: { mergeable: "mergeable", mergeState: "CLEAN", reviewDecision: "approved", armed: false, queued: false, queuePosition: null },
};

/** A board with pull request 7 of the run of A11-1, over `world`: its `record` on the code host, the `holds` on record, the queue's `entries`, and `over` what replaces dependencies. */
function board(world: World = {}) {
  const { record = { head: HEAD, holdEvents: [] }, holds, entries = [RUN], over = {} } = world;
  const tracker = createFakeTracker([fakeTicket("A11-1", { description: "## Problem\n\nStuck.\n" })]);
  const host = createFakeCodeHost();
  host.seedPull("a11ign/lab", 7, { head: HEAD, record });
  const stateDirectory = temporaryDirectory("hold-route-");
  if (holds !== undefined) writeHolds(stateDirectory, holds);
  const reviewed: string[] = [];
  const dependencies: PullHoldDependencies = {
    source: tracker, now: () => NOW, codeHost: host, repositories: async () => ["a11ign/lab"], stateDir: stateDirectory, queue: () => ({ entries }) as unknown as Queue,
    review: async (url) => { reviewed.push(url); host.calls.push(`review ${url}`); return { said: "started" } as never; }, ...over,
  };
  const ask = (route: "hold" | "release") => async (body: Record<string, unknown> = {}) => {
    const answer = await pullHoldRoute(dependencies, { method: "POST", path: `/api/pulls/${route}`, body: { pull: "lab#7", confirm: true, ...(route === "hold" && { why: "the migration" }), ...body } });
    return present(answer, "the answer");
  };
  const decisions = async (): Promise<string> => {
    const read = await tracker.read("A11-1");
    return read?.description ?? "";
  };
  const writes = (): string[] => host.calls.filter((call) => /^(setDraft|holdFromQueue|commentOnPull|requestStackMerge|review)\b/.test(call));
  return { host, stateDir: stateDirectory, reviewed, decisions, writes, hold: ask("hold"), release: ask("release"), file: () => readHeldPulls(join(stateDirectory, "tickets", "A11-1")).pulls.get(URL) };
}

const errorOf = ([status, answer]: [number, unknown]): [number, string] => [status, (answer as ErrorBody).error];

test("HEY-561: hold_pr makes the pull request a draft, records the hold for the board and the run, puts the label on and records why", async () => {
  const world = board();
  const [status, answer] = await world.hold({ who: "Dan" });
  assert.equal(status, 200, JSON.stringify(answer));
  assert.deepEqual(world.writes(), [`setDraft ${URL} true`, `holdFromQueue ${URL} true`]);
  assert.deepEqual(readHolds(world.stateDir)[URL], { key: "A11-1", since: NOW, forPerson: true, onPurpose: { reason: "the migration", who: "Dan", at: "2026-12-29T12:00:00.000Z" } });
  assert.deepEqual([world.file()?.held, world.file()?.who], [true, "Dan"]);
  assert.match(await world.decisions(), /does not merge, and is not reviewed, until it is released with release_pr\. It waits for the migration/);
  const [, again] = await world.hold({ why: "something else" });
  assert.match(JSON.stringify(again), /"replaced":true/);
  assert.equal(readHolds(world.stateDir)[URL]?.onPurpose?.reason, "something else");
});

test("HEY-561: a hold needs a reason of one line, a ticket, and an open pull request", async () => {
  const unreasoned = await Promise.all([undefined, " ", "a\nb"].map((why) => board().hold({ why })));
  assert.deepEqual(unreasoned.map(([status]) => status), [400, 400, 400]);
  const ticketless = await board({ entries: [] }).hold();
  assert.equal(ticketless[0], 409);
  assert.match(errorOf(ticketless)[1], /no ticket.*disarm/);
  const closed = await board({ record: { state: "closed" } }).hold();
  assert.match(errorOf(closed)[1], /lab#7 is closed/);
  const none = board({ entries: [] });
  await none.hold();
  assert.deepEqual(none.writes(), []);
});

test("HEY-561: a host that will not make it a draft, or will not take the label, is said, and the label is asked again", async () => {
  const undrafted = board();
  undrafted.host.setDraft = async () => { throw new Error("not allowed"); };
  assert.deepEqual(errorOf(await undrafted.hold()), [502, "the code host did not make a11ign/lab#7 a draft: not allowed: nothing was done"]);
  assert.equal(readHolds(undrafted.stateDir)[URL], undefined);

  const unlabelled = board();
  unlabelled.host.queues.holdRefusal = "HTTP 403";
  assert.match(errorOf(await unlabelled.hold())[1], /is a draft, but it is not held whole: HTTP 403/);
  assert.deepEqual([readHolds(unlabelled.stateDir)[URL]?.refused, readHolds(unlabelled.stateDir)[URL]?.why], [true, "HTTP 403"]);
});

test("HEY-561: release records, marks ready, ends the hold, comments, asks the arm bot of an approved head and starts the review, in that order", async () => {
  const world = board({ record: APPROVED, holds: { [URL]: HELD } });
  const [status, answer] = await world.release({ why: "it ran" });
  assert.equal(status, 200, JSON.stringify(answer));
  assert.deepEqual(world.writes(), [`setDraft ${URL} false`, `holdFromQueue ${URL} false`, `commentOnPull ${URL}`, "requestStackMerge a11ign/lab#7", `review ${URL}`]);
  const { stillHeld, comment, arm, review } = answer as Released;
  assert.deepEqual([stillHeld, comment, arm, review], [null, "posted", "asked", "started"]);
  assert.equal(readHolds(world.stateDir)[URL], undefined);
  assert.equal(world.file()?.held, false);
  assert.equal(await holdEndOf(world.stateDir, URL), NOW, "HEY-585: when the hold ended");
  assert.match(await world.decisions(), /Release https:\/\/github\.com\/a11ign\/lab\/pull\/7 at 2222222 from its hold on purpose: it ran/);
});

test("HEY-561: an unapproved head is not asked of the arm bot, and a review not yet due starts by itself later", async () => {
  const world = board({ holds: { [URL]: HELD }, over: { review: async () => { throw new HandReviewRefusalError(409, "its required checks have not settled green"); } } });
  const [, answer] = await world.release();
  const { arm, review } = answer as Released;
  assert.match(arm, /not approved yet/);
  assert.match(review, /not started now: its required checks have not settled green\. Where only checks not yet green keep it/);
  assert.equal(world.host.stackMerges.requests.length, 0);
});

test("HEY-561: what else holds it keeps the label, and the answer names it", async () => {
  const byHand = { who: null, at: "2026-12-29T09:00:00.000Z" };
  const world = board({ record: APPROVED, holds: { [URL]: { ...HELD, byHand } } });
  const [, answer] = await world.release();
  assert.match((answer as Released).stillHeld ?? "", /disarm/);
  assert.equal((answer as Released).arm, "not asked, since it is still held");
  assert.ok(!world.writes().includes(`holdFromQueue ${URL} false`));
  assert.deepEqual(readHolds(world.stateDir)[URL]?.byHand, byHand);
  assert.equal(readHolds(world.stateDir)[URL]?.onPurpose, undefined);
  assert.equal(world.reviewed.length, 1, "disarm holds the merge, not the review");
  assert.equal(await holdEndOf(world.stateDir, URL), undefined, "HEY-585: the label stays on");
});

test("HEY-561: a release of a pull request not held on purpose lifts no label and drops no record, and says what holds it", async () => {
  const unrecorded = board({ record: { head: HEAD, holdEvents: [], labels: ["hold:board"] } });
  const [, answer] = await unrecorded.release();
  assert.equal((answer as Released).stillHeld, "it carries hold:board");
  assert.ok(unrecorded.writes().every((call) => !call.startsWith("holdFromQueue")));

  const round = { key: "A11-1", since: 1 };
  const recorded = board({ holds: { [URL]: round } });
  await recorded.release();
  assert.deepEqual(readHolds(recorded.stateDir)[URL], round);
  assert.ok(recorded.writes().every((call) => !call.startsWith("holdFromQueue")));
});

test("HEY-561: a release that cannot mark it ready releases nothing, and one whose label stays on is finished by calling again", async () => {
  const unready = board({ holds: { [URL]: HELD } });
  unready.host.setDraft = async () => { throw new Error("not allowed"); };
  assert.match(errorOf(await unready.release())[1], /did not mark a11ign\/lab#7 ready, so nothing was released: not allowed/);
  assert.deepEqual(readHolds(unready.stateDir)[URL], HELD);
  assert.equal(unready.reviewed.length, 0);

  const labelled = board({ holds: { [URL]: HELD } });
  labelled.host.queues.holdRefusal = "HTTP 403";
  assert.match(errorOf(await labelled.release())[1], /marked ready, but its hold did not end: HTTP 403\. Call release_pr again/);
  assert.deepEqual([readHolds(labelled.stateDir)[URL], labelled.reviewed.length], [HELD, 0]);
  labelled.host.queues.holdRefusal = null;
  const [status3] = await labelled.release();
  assert.equal(status3, 200);
  assert.equal(readHolds(labelled.stateDir)[URL], undefined);
});

test("HEY-561: a draft a person made by hand is theirs: refused before anything is written, naming who and when", async () => {
  const hold = { by: "dan", how: "draft" as const, at: "2026-12-29T08:00:00Z" };
  const read = async (): Promise<PersonHoldRead> => ({ state: "open", hold });
  const world = board({ holds: { [URL]: HELD }, over: { personHold: read } });
  const before = await world.decisions();
  assert.match(errorOf(await world.release())[1], /held by dan \(made a draft at 2026-12-29T08:00:00Z\).*mark it ready on GitHub/);
  assert.deepEqual([world.writes(), await world.decisions()], [[], before]);
  const [unread] = await board({ holds: { [URL]: HELD }, over: { personHold: async () => "unread" } }).release();
  assert.equal(unread, 503);
  const [lastRead] = await board({ holds: { [URL]: { ...HELD, person: hold } } }).release();
  assert.equal(lastRead, 409, "what the watch last read stands where the board cannot read");
});

test("HEY-561: a board or a host that cannot hold says so", async () => {
  const [unable] = await board({ over: { stateDir: undefined } }).hold();
  assert.equal(unable, 501);
  const older = { ...createFakeCodeHost(), setDraft: undefined };
  assert.match(errorOf(await board({ over: { codeHost: older } }).release())[1], /cannot setDraft/);
  const [unconfirmed] = await board().release({ confirm: false });
  assert.equal(unconfirmed, 400);
});

test("HEY-585: a release whose lift the host refuses records no end", async () => {
  const world = board({ record: APPROVED, holds: { [URL]: HELD } });
  world.host.queues.holdRefusal = "HTTP 403";
  await world.release();
  assert.equal(await holdEndOf(world.stateDir, URL), undefined);
});

const REMOVED: QueueHead = { head: HEAD, step: "held", removals: 3, held: true, jobs: ["unit"], tests: [{ job: "unit", name: "test_shuts_itself (m.C.test_shuts_itself)" }] };
const heldRun = (over: Partial<Entry> = {}): Entry => ({ ...RUN, queueHeads: { [URL]: REMOVED }, ...over });
const LABELLED: Partial<PullRecord> = { ...APPROVED, draft: false, labels: ["hold:board"] };

test("HEY-693: release_pr with a reason ends the hold after removals: recorded, the label off, the arm bot asked, and said as released", async () => {
  const world = board({ record: LABELLED, entries: [heldRun()] });
  const [status, answer] = await world.release({ why: "the test is mended" });
  assert.equal(status, 200, JSON.stringify(answer));
  const { ended, stillHeld, arm } = answer as Released;
  assert.deepEqual([ended, stillHeld, arm], [["its hold after 3 removals from the merge queue"], null, "asked"]);
  assert.ok(world.writes().includes(`holdFromQueue ${URL} false`));
  assert.equal(releasedAt(world.stateDir, URL, HEAD), NOW);
  assert.match(await world.decisions(), /at 2222222 from its hold after 3 removals from the merge queue: the test is mended/);
  assert.deepEqual(world.host.pullAt(URL)?.replies.map(({ text }) => text), ["Released from its hold after 3 removals from the merge queue by the owner."]);
});

test("HEY-693: release_pr with no reason refuses the hold after removals, naming the tests and the ways out, and writes nothing", async () => {
  const world = board({ record: LABELLED, entries: [heldRun()] });
  const before = await world.decisions();
  assert.deepEqual(errorOf(await world.release()), [409, "refused: a11ign/lab#7 is held because the merge queue removed it 3 times, by test_shuts_itself (unit). Give why to end the hold, or push to it: nothing was done"]);
  assert.deepEqual([world.writes(), await world.decisions(), releasedAt(world.stateDir, URL, HEAD)], [[], before, undefined]);
});

test("HEY-693: a hold after removals made at another head is gone by the push, and needs no reason", async () => {
  const world = board({ record: LABELLED, entries: [heldRun({ queueHeads: { [URL]: { ...REMOVED, head: "an older head" } } })] });
  const [status, answer] = await world.release();
  assert.deepEqual([status, (answer as Released).ended], [200, []]);
  assert.equal(releasedAt(world.stateDir, URL, HEAD), undefined);
});

test("HEY-693: a release that the label outlives is finished by calling again", async () => {
  const world = board({ record: LABELLED, entries: [heldRun()] });
  world.host.queues.holdRefusal = "HTTP 403";
  assert.match(errorOf(await world.release({ why: "mended" }))[1], /its hold did not end: HTTP 403\. Call release_pr again/);
  world.host.queues.holdRefusal = null;
  const [status, answer] = await world.release();
  assert.deepEqual([status, (answer as Released).stillHeld], [200, null]);
  assert.ok(world.writes().includes(`holdFromQueue ${URL} false`));
});

test("HEY-693: a hold on purpose ends in the same call, and a person's own label is named as still holding it", async () => {
  const both = board({ record: LABELLED, entries: [heldRun()], holds: { [URL]: HELD } });
  const [, answer] = await both.release({ why: "done" });
  assert.deepEqual((answer as Released).ended, ["its hold after 3 removals from the merge queue", "its hold on purpose"]);
  assert.equal(readHolds(both.stateDir)[URL], undefined);

  const labelled = board({ record: { ...LABELLED, labels: ["hold:board", "hold:dan"] }, entries: [heldRun()] });
  const [, said] = await labelled.release({ why: "done" });
  const { stillHeld, until, arm } = said as Released;
  assert.deepEqual([stillHeld, until, arm], ["it carries hold:dan", "taking the label off ends", "not asked, since it is still held"]);
  const [comment] = labelled.host.pullAt(URL)?.replies.map(({ text }) => text) ?? [];
  assert.equal(comment, "Still held: it carries hold:dan, which taking the label off ends. The owner ended its hold after 3 removals from the merge queue.");
});

test("HEY-693: a disarm keeps the label through the release, and the answer says arm ends it; a round under way is named", async () => {
  const byHand = { who: null, at: "2026-12-29T09:00:00.000Z" };
  const disarmed = board({ record: LABELLED, entries: [heldRun()], holds: { [URL]: { key: "A11-1", since: 1, byHand } } });
  const [, answer] = await disarmed.release({ why: "done" });
  assert.match((answer as Released).stillHeld ?? "", /disarm/);
  assert.equal((answer as Released).until, "`arm` ends");
  assert.ok(!disarmed.writes().includes(`holdFromQueue ${URL} false`));
  assert.deepEqual(readHolds(disarmed.stateDir)[URL]?.byHand, byHand);

  const working = board({ record: LABELLED, entries: [heldRun({ phase: "running" })] });
  const [, during] = await working.release({ why: "done" });
  assert.equal((during as Released).stillHeld, "a round of A11-1 has not answered");
});

test("HEY-693: a round that spares the pull request holds nothing of it, so the release is said and the arm bot asked", async () => {
  const sparing = heldRun({ phase: "running", roundScope: { spares: { [URL]: HEAD }, unapproved: {} } as unknown as Entry["roundScope"] });
  const world = board({ record: LABELLED, entries: [sparing] });
  const [, answer] = await world.release({ why: "done" });
  const { stillHeld, arm } = answer as Released;
  assert.deepEqual([stillHeld, arm], [null, "asked"]);
});

test("HEY-693: a release of a pull request the run's ask holds says so, and that answering the ask ends it", async () => {
  const world = board({ record: LABELLED, holds: { [URL]: { key: "A11-1", since: 1, ask: { text: "is it safe?", at: 1 } } } });
  const [, answer] = await world.release();
  assert.equal((answer as Released).until, "answering the run's ask ends");
});
