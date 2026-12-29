import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { UpdateBranchResult } from "../../plugins/contracts/code-host/pull-writes.types.ts";
import { createFakeCodeHost, fakePullUrl } from "../../plugins/fakes/code-host.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { WorldOptions } from "./pool-restack-close.types.ts";

const REPOSITORY = "a11ign/agent-org";
const BOTTOM = fakePullUrl(REPOSITORY, 1);
const NEXT = fakePullUrl(REPOSITORY, 2);
const BOTTOM_BRANCH = "a11-1-the-bottom-member";
const NEXT_BRANCH = "a11-2-the-next-member";
const NEXT_HEAD = "b".repeat(40);
const MERGED_IN_HEAD = "c".repeat(40);
const NOW = 1_000_000;
const RESTACKED = "#2 restacked on main after #1 merged";
const CLOSED = "#2 closed: everything it held merged with #1";

const bottomRun = (): Entry => ({ ticket: { key: "A11-1" }, phase: "finished", outcome: { kind: "reviewed", prs: [{ repo: "agent-org", url: BOTTOM }] }, pullStates: { [BOTTOM]: "merged" } }) as unknown as Entry;

/**
 * The member was not closed: no close was asked, it reads open, and the card still says it was restacked.
 * @param scene the run's world as the test reads it
 * @param scene.host the fake code host
 * @param scene.next reads the member's run as the queue holds it now
 * @param scene.closes counts the closes asked of the host
 */
async function assertKeptOpen({ host, next, closes }: Pick<ReturnType<typeof world>, "host" | "next" | "closes">): Promise<void> {
  assert.equal(closes(), 0);
  assert.equal(await host.readPullState(NEXT), "OPEN");
  assert.equal(present(next().retargets, "the retarget notes of the next member")[NEXT], RESTACKED);
}

/**
 * The run of the next member: finished, stacked on A11-1's branch, its pull request open.
 * @param over the fields that replace the defaults of the run
 */
const nextRun = (over: Record<string, unknown> = {}): Entry => ({
  ticket: { key: "A11-2", branch: "a11-2-work" }, phase: "finished", finishedAt: NOW / 2, outcome: { kind: "reviewed", prs: [{ repo: "agent-org", url: NEXT }] }, pullStates: { [NEXT]: "open" },
  blockers: [{ key: "A11-1", state: "started", status: "In Review", branch: BOTTOM_BRANCH, pulls: {} }],
  stackBase: { key: "A11-1", repo: "agent-org", branch: BOTTOM_BRANCH, sha: "d".repeat(40) }, ...over,
}) as unknown as Entry;

/**
 * A stack of #1 (merged into `main`) and #2 above it, with a run for each. #2 starts with a file of its own. `restacked` moves it through the sweep that restacks it, and `emptied` is what the merge of `main` leaves it: no file of its own, at a new head,
 * as GitHub reads a pull request whose work merged below it.
 * @param over the code host and the next run's fields a test changes
 * @param over.codeHost the code host to use in place of the fake
 * @param over.next the fields that replace the defaults of the next run
 */
function world(over: WorldOptions = {}) {
  const host = createFakeCodeHost("worker-bot");
  host.seedPull(REPOSITORY, 1, { head: BOTTOM_BRANCH, state: "merged" });
  host.seedPull(REPOSITORY, 2, { head: NEXT_BRANCH, base: BOTTOM_BRANCH, files: [".acceptance/admin~a11-2.md", "src/the-next-member.ts"] });
  present(host.pullAt(NEXT), "the pull request of the next member").head = NEXT_HEAD;
  const fixture = poolFixture({ keys: ["A11-2"], now: () => NOW });
  fixture.store.set({ ...fixture.store.get(), entries: [bottomRun(), nextRun(over.next)] });
  const pool = fixture.restart({ codeHost: over.codeHost?.(host) ?? host });
  const next = () => present(fixture.store.get().entries.find((entry) => entry.ticket.key === "A11-2"), "the queue entry of A11-2");
  const reads = () => host.calls.filter((call) => call === `readPullFeedback ${NEXT}`).length;
  const closes = () => host.calls.filter((call) => call === `closePull ${NEXT}`).length;
  const restacked = async () => {
    await pool.retargetStacked();
    assert.equal(present(next().retargets, "the retarget notes of the next member")[NEXT], RESTACKED, "the first sweep restacks it");
    present(host.pullAt(NEXT), "the pull request of the next member").head = MERGED_IN_HEAD;
  };
  const emptied = () => { present(host.pullAt(NEXT), "the pull request of the next member").files = [".acceptance/admin~a11-2.md"]; };
  const sawEmpty = async () => {
    await pool.retargetStacked();
    assert.equal(closes(), 0, "one read of an empty list closes nothing");
    assert.equal(present(next().retargets, "the retarget notes of the next member")[NEXT], RESTACKED);
  };
  const emptyOnce = async () => { await restacked(); emptied(); await sawEmpty(); };
  const restartedAs = async (answer: UpdateBranchResult) => {
    await restacked();
    emptied();
    host.branchUpdates.answers.set(NEXT, answer);
    return fixture.restart({ codeHost: host });
  };
  return { host, pool, next, reads, closes, restacked, emptied, sawEmpty, emptyOnce, restartedAs, fixture };
}

test("A11-248: an empty member is closed with a comment, the card says so, and a further sweep closes nothing again", async () => {
  const { host, pool, next, closes, restacked, emptied, sawEmpty } = world();
  await restacked();
  assert.equal(closes(), 0, "the sweep that restacked it did not close it");
  emptied();
  await sawEmpty();
  await pool.retargetStacked();
  assert.deepEqual(host.closes.closed, [{ url: NEXT, comment: "Closed by atomaut: everything #2 held merged with #1, so it has no changes of its own left." }]);
  assert.equal(await host.readPullState(NEXT), "CLOSED");
  assert.equal(present(next().retargets, "the retarget notes of the next member")[NEXT], CLOSED);
  await pool.retargetStacked();
  assert.equal(closes(), 1, "one close in all");
  assert.equal(present(next().retargets, "the retarget notes of the next member")[NEXT], CLOSED, "and the note stays while the pull request is listed");
});

test("A11-248: a read at the head the restack was made at is not trusted, but the same head is after the branch was found up to date", async () => {
  const stale = world();
  await stale.restacked();
  present(stale.host.pullAt(NEXT), "the pull request of the next member").head = NEXT_HEAD;
  stale.emptied();
  await stale.pool.retargetStacked();
  assert.equal(stale.closes(), 0, "a stale read right after the merge");
  assert.equal(present(stale.next().retargets, "the retarget notes of the next member")[NEXT], RESTACKED);
  const current = world();
  current.host.branchUpdates.answers.set(NEXT, { kind: "up-to-date" });
  await current.pool.retargetStacked();
  current.emptied();
  await current.sawEmpty();
  await current.pool.retargetStacked();
  assert.equal(current.closes(), 1, "nothing moved, so the head is the head");
});

test("A11-248: a member with a file of its own is not closed, and is not read again at the same head", async () => {
  const { host, pool, next, reads, closes, restacked } = world();
  await restacked();
  await pool.retargetStacked();
  await pool.retargetStacked();
  assert.equal(reads(), 1, "read once at its head");
  assert.equal(closes(), 0);
  assert.equal(present(next().retargets, "the retarget notes of the next member")[NEXT], RESTACKED);
  present(host.pullAt(NEXT), "the pull request of the next member").head = "e".repeat(40);
  await pool.retargetStacked();
  assert.equal(reads(), 2, "and again once the head moved");
});

test("A11-248: a member whose list of files was cut short is not closed", async () => {
  const { host, pool, next, closes, restacked, emptied } = world();
  await restacked();
  emptied();
  present(host.pullAt(NEXT), "the pull request of the next member").feedback = { filesComplete: false };
  await pool.retargetStacked();
  assert.equal(closes(), 0);
  assert.equal(present(next().retargets, "the retarget notes of the next member")[NEXT], RESTACKED);
});

test("A11-248: a refused close keeps GitHub's reason on the card and is tried again on the next sweep", async () => {
  const { host, pool, next, closes, emptyOnce } = world();
  await emptyOnce();
  host.closes.refusals.set(NEXT, "Resource not accessible by integration");
  await pool.retargetStacked();
  assert.equal(present(next().retargets, "the retarget notes of the next member")[NEXT], "#2 has no changes of its own after #1 merged, and closing it failed: Resource not accessible by integration; atomaut tries again");
  assert.equal(await host.readPullState(NEXT), "OPEN");
  host.closes.refusals.clear();
  await pool.retargetStacked();
  assert.equal(closes(), 2, "tried again");
  assert.equal(present(next().retargets, "the retarget notes of the next member")[NEXT], CLOSED);
});

test("A11-248: a code host without closePull gets the note that says to close the member, and no call", async () => {
  const { host, pool, next, closes, emptyOnce } = world({ codeHost: (fake) => ({ ...fake, closePull: undefined }) });
  await emptyOnce();
  await pool.retargetStacked();
  assert.equal(present(next().retargets, "the retarget notes of the next member")[NEXT], "#2 has no changes of its own after #1 merged: close it, because this code host cannot");
  assert.equal(closes(), 0);
  assert.deepEqual(host.closes.closed, []);
  present(host.pullAt(NEXT), "the pull request of the next member").files = ["src/the-next-member.ts"];
  await pool.retargetStacked();
  assert.equal(present(next().retargets, "the retarget notes of the next member")[NEXT], RESTACKED, "a member that gained a file of its own is not to be closed any more");
});

test("A11-248: a board that restarted after it restacked a member asks the host once whether the branch has main, then closes it on two reads that find it empty", async () => {
  const { host, pool, next, closes, restartedAs } = world();
  const restarted = await restartedAs({ kind: "up-to-date" });
  const asked = () => host.branchUpdates.asked.length;
  const before = asked();
  await restarted.retargetStacked();
  assert.equal(asked() - before, 1, "the restart lost the head the restack was made at, so the host is asked whether the branch has main");
  await restarted.retargetStacked();
  assert.equal(closes(), 0, "the first read of it empty");
  await restarted.retargetStacked();
  assert.equal(closes(), 1, "the second closes it");
  assert.equal(asked() - before, 1, "and the host is not asked again");
  assert.equal(present(next().retargets, "the retarget notes of the next member")[NEXT], CLOSED);
  await pool.retargetStacked();
  assert.equal(closes(), 1);
});

test("A11-248: after a restart a read that still shows the head from before the restack does not close the member, however often it repeats", async () => {
  const { host, next, closes, restartedAs } = world();
  const restarted = await restartedAs({ kind: "updated" });
  for (let sweep = 0; sweep < 4; sweep += 1) await restarted.retargetStacked();
  await assertKeptOpen({ host, next, closes });
  present(host.pullAt(NEXT), "the pull request of the next member").head = "f".repeat(40);
  await restarted.retargetStacked();
  await restarted.retargetStacked();
  assert.equal(closes(), 1, "it is closed once a head past the restack reads empty twice");
});

test("HEY-90: an empty member of a run a person stopped is left open", async () => {
  const { host, pool, next, closes, restacked, emptied } = world();
  await restacked();
  emptied();
  Object.assign(next(), { outcome: { kind: "stopped" }, opened: [{ repo: "agent-org", url: NEXT }] });
  await pool.retargetStacked();
  await pool.retargetStacked();
  await assertKeptOpen({ host, next, closes });
});

test("HEY-90: after a restart, a ticket the tracker settles while the member's files are read has nothing merged into its branch", async () => {
  const { host, next, restacked, emptied, fixture } = world();
  await restacked();
  emptied();
  const restarted = fixture.restart({ codeHost: { ...host, readPullFeedback: async (url, account) => {
    Object.assign(next(), { trackerState: "completed" });
    return host.readPullFeedback(url, account);
  } } });
  const askedBefore = host.branchUpdates.asked.length;
  await restarted.retargetStacked();
  assert.equal(host.branchUpdates.asked.length, askedBefore);
});

test("HEY-90: an empty member whose ticket the tracker settles while its files are read is left open", async () => {
  let isSettling = false;
  const { host, pool, next, closes, emptyOnce } = world({ codeHost: (fake) => ({ ...fake, readPullFeedback: async (url, account) => {
    if (isSettling) Object.assign(next(), { trackerState: "completed" });
    return fake.readPullFeedback(url, account);
  } }) });
  await emptyOnce();
  isSettling = true;
  await pool.retargetStacked();
  await assertKeptOpen({ host, next, closes });
});

test("A11-248: a member whose restack conflicted is never closed, whatever its files", async () => {
  const { host, pool, next, closes, emptied } = world({ next: { rounds: 3, conflictBase: { [NEXT]: `merged ${BOTTOM}` } } });
  host.branchUpdates.answers.set(NEXT, { kind: "conflict" });
  await pool.retargetStacked();
  assert.match(present(next().retargets, "the retarget notes of the next member")[NEXT], /^#2 conflicts with main after #1 merged/);
  present(host.pullAt(NEXT), "the pull request of the next member").head = MERGED_IN_HEAD;
  emptied();
  await pool.retargetStacked();
  await pool.retargetStacked();
  assert.equal(closes(), 0);
});

test("A11-248: a member whose restack was refused is never closed, whatever its files", async () => {
  const { host, pool, next, closes, emptied } = world();
  host.branchUpdates.answers.set(NEXT, { kind: "refused", reason: "expected head sha didn't match" });
  emptied();
  await pool.retargetStacked();
  await pool.retargetStacked();
  assert.match(present(next().retargets, "the retarget notes of the next member")[NEXT], /could not be restacked/);
  assert.equal(closes(), 0, "it is restacked again, not closed");
});

test("A11-248: a closed member starts nothing: the watch and a refresh of the tracker leave the run finished, with no round queued", async () => {
  const { pool, next, emptyOnce, host } = world();
  await emptyOnce();
  await pool.retargetStacked();
  present(host.pullAt(NEXT), "the pull request of the next member").feedback = { conflicting: true };
  present(host.pullAt(NEXT), "the pull request of the next member").merge = { armed: false, mergeable: false };
  await pool.watchFeedback();
  await pool.refreshTracker();
  await pool.watchFeedback();
  assert.equal(next().phase, "finished");
  assert.equal(next().rounds ?? 0, 0, "no round");
  assert.equal(next().feedback, undefined);
});

test("A11-248: a first read of an empty list that a second read does not repeat closes nothing (a file list can lag a push)", async () => {
  const { host, pool, next, closes, emptyOnce } = world();
  await emptyOnce();
  present(host.pullAt(NEXT), "the pull request of the next member").files = [".acceptance/admin~a11-2.md", "src/added-after-the-merge.ts"];
  await pool.retargetStacked();
  await pool.retargetStacked();
  assert.equal(closes(), 0);
  assert.equal(present(next().retargets, "the retarget notes of the next member")[NEXT], RESTACKED);
});

test("A11-248: a member another run is stacked on is not closed, so that run keeps a base that can merge", async () => {
  const above = { ticket: { key: "A11-3", branch: "a11-3-work" }, phase: "running", blockers: [{ key: "A11-2", state: "started", status: "In Review", branch: NEXT_BRANCH, pulls: {} }] } as unknown as Entry;
  const { pool, next, closes, emptyOnce, fixture, host } = world();
  fixture.store.set({ ...fixture.store.get(), entries: [...fixture.store.get().entries, above] });
  await emptyOnce();
  for (let sweep = 0; sweep < 3; sweep += 1) await pool.retargetStacked();
  await assertKeptOpen({ host, next, closes });
});

test("A11-248: a member that is closed is not handed to the arm bot, and one the board could not close still is, as before", async () => {
  const approved = (scene: ReturnType<typeof world>) => {
    const ready = { pullHeads: { [NEXT]: { head: MERGED_IN_HEAD, approved: true, review: "approved" as const, red: [], pending: [] } }, outcomeHeads: { [NEXT]: MERGED_IN_HEAD } };
    scene.fixture.store.set({ ...scene.fixture.store.get(), entries: scene.fixture.store.get().entries.map((entry) => (entry.ticket.key === "A11-2" ? { ...entry, ...ready } : entry)) });
    scene.host.stackMerges.facts.set(NEXT, { stacked: true });
  };
  const closed = world();
  await closed.emptyOnce();
  approved(closed);
  await closed.pool.retargetStacked();
  await closed.pool.retargetStacked();
  assert.deepEqual(closed.host.stackMerges.requests, [], "closed, so there is nothing to merge");
  assert.equal(present(closed.next().retargets, "the retarget notes of the next member")[NEXT], CLOSED);
  const refused = world();
  await refused.emptyOnce();
  approved(refused);
  refused.host.closes.refusals.set(NEXT, "Resource not accessible by integration");
  await refused.pool.retargetStacked();
  assert.equal(refused.host.stackMerges.requests.length, 1, "an empty member the board cannot close is merged as it was");
});
