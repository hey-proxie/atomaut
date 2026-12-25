// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is the in-memory fake, and the state is a directory of the test's own
/**
 * HEY-305: A PERSON'S HOLD ON THE BOARD. #2603 as it stood at 23:28: a person had made it a draft and taken it out of the merge queue. The board keeps the label on it, says so on the card, asks the arm bot for nothing, and lets go only once a
 * person marks it ready or queues it, or a new commit is reviewed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { AT_2328, HEAD, NEW_HEAD, PERSON_QUEUED, PERSON_READIED, push, review } from "../../holds/person-hold.fixtures.ts";
import type { HoldEvent } from "../../plugins/contracts/code-host-rows.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { finish } from "../queue/queue-transitions.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { answerQueue } from "../pool-merge-queue/pool-merge-queue.ts";
import { askUpdate } from "../pool-checks/pool-checks.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { askRefusal, holdNoteOf, watchPersonHolds } from "./person.ts";
import type { FinishedOptions, Pulls } from "./person.types.ts";
import { mergeHoldsPath, readHolds } from "./store.ts";
import { sweepMergeHolds } from "./sweep.ts";

const REPO = "hey-proxie/atomaut";
const URL = `https://github.com/${REPO}/pull/2603`;
const PR = { repo: "atomaut", url: URL };
const LINE = "Held by DanBeckDev (taken out of the merge queue at 23:28 UTC): the board leaves it until a person marks it ready or a new commit is reviewed";

const finished = ({ kind = "ready-pr", ...over }: FinishedOptions = {}): Entry => ({ ticket: { key: "HEY-299" }, phase: "finished", review: [PR], outcome: { kind, prs: [PR], reason: "r" }, ...over }) as unknown as Entry;
const openRead = { url: URL, read: { state: "open", head: HEAD, queue: { queued: false, removals: [] } } } as unknown as Pulls[number];

function world(entry: Entry = finished()) {
  const host = createFakeCodeHost();
  const seed = (events: readonly HoldEvent[] | undefined, head = HEAD) => host.seedPull(REPO, 2603, { record: { head, ...(events === undefined ? {} : { holdEvents: events }) } });
  seed(AT_2328);
  let entries = [entry];
  const stateDirectory = temporaryDirectory("person-holds-");
  const context = { codeHost: host, store: { get: () => ({ entries }) as unknown as Queue }, settings: { stateDir: stateDirectory }, ownLogin: { value: null }, now: () => 5 } as unknown as PoolContext;
  return {
    host, ctx: context, stateDir: stateDirectory, seed,
    set: (next: Entry[]) => { entries = next; },
    pass: async () => { await watchPersonHolds(context, entries.filter((each) => each.phase === "finished")); await sweepMergeHolds(context); return host.queues.holds.splice(0); },
  };
}

test("HEY-305: a pull request a person drafted and dequeued is held, the card says so, and the arm bot is refused", async () => {
  const board = world();
  assert.deepEqual(await board.pass(), [{ url: URL, on: true }]);
  assert.equal(holdNoteOf(board.stateDir, URL), LINE);
  assert.equal(askRefusal(board.stateDir, URL), "held by DanBeckDev (taken out of the merge queue at 2026-12-22T23:28:08Z)");
  assert.deepEqual(await board.pass(), [], "a steady hold makes no calls");
  const answer = await answerQueue(board.ctx, finished(), [openRead]);
  assert.equal(answer.heads[URL]?.note, LINE);
  assert.deepEqual(answer.withoutRound, answer.heads);
  assert.equal(answer.feedback ?? answer.conflict, null);
});

for (const [how, events, head] of [
  ["a person marks it ready", [...AT_2328, PERSON_READIED], HEAD],
  ["a person queues it", [...AT_2328, PERSON_QUEUED], HEAD],
  ["a new commit is reviewed", [...AT_2328, push(NEW_HEAD), review(NEW_HEAD)], NEW_HEAD],
] as const) {
  test(`HEY-305: the hold lifts when ${how}, and its line goes`, async () => {
    const board = world();
    await board.pass();
    const before = { head: HEAD, step: "named", removals: 1, note: "removed from the merge queue: manual" } as const;
    const held = await answerQueue(board.ctx, finished({ kind: "ready-pr", queueHeads: { [URL]: before } }), [openRead]);
    assert.deepEqual(held.heads[URL]?.holding, { before });
    board.seed(events, head);
    assert.deepEqual(await board.pass(), [{ url: URL, on: false }]);
    assert.deepEqual([readHolds(board.stateDir), askRefusal(board.stateDir, URL), holdNoteOf(board.stateDir, URL)], [{}, null, null]);
    const lifted = await answerQueue(board.ctx, finished({ kind: "ready-pr", queueHeads: held.heads }), [openRead]);
    assert.deepEqual([lifted.heads[URL]?.note === LINE, lifted.heads[URL]?.holding], [false, undefined]);
  });
}

test("HEY-305: a person who drafts it while a round runs keeps it held when the round ends", async () => {
  const board = world(finished({ kind: "ready-pr", phase: "running" }));
  board.seed([]);
  assert.deepEqual(await board.pass(), [{ url: URL, on: true }]);
  board.seed(AT_2328);
  board.set([finished({ kind: "reviewed" })]);
  await sweepMergeHolds(board.ctx);
  assert.deepEqual(board.host.queues.holds.splice(0), [], "the label is not lifted");
  assert.equal(readHolds(board.stateDir)[URL]?.person?.by, "DanBeckDev");
});

test("HEY-305: a hold outlives its ticket, and is not lifted by a read that fails or says nothing", async () => {
  const board = world();
  await board.pass();
  board.set([]);
  assert.deepEqual(await board.pass(), [], "the ticket left the queue");
  board.host.seedPull(REPO, 2603, { record: null });
  assert.deepEqual(await board.pass(), [], "unreadable");
  board.seed(undefined);
  assert.deepEqual(await board.pass(), [], "a host that gives no events");
  assert.equal(readHolds(board.stateDir)[URL]?.person?.by, "DanBeckDev");
  board.seed([...AT_2328, PERSON_READIED]);
  assert.deepEqual(await board.pass(), [{ url: URL, on: false }]);
});

test("HEY-305: a round that did not answer keeps the label after the person lets go", async () => {
  const board = world(finished({ kind: "crashed", phase: "queued" }));
  await board.pass();
  board.set([finished({ kind: "crashed" })]);
  await board.pass();
  board.seed([...AT_2328, PERSON_READIED]);
  assert.deepEqual(await board.pass(), []);
  assert.deepEqual(Object.keys(readHolds(board.stateDir)), [URL]);
});

test("HEY-305: a refused hold is on the card with why", async () => {
  const board = world();
  board.host.queues.holdRefusal = "HTTP 403";
  await board.pass();
  assert.equal(holdNoteOf(board.stateDir, URL), `${LINE}; could not be held from the queue (HTTP 403)`);
});

test("HEY-305: a refused round hold alone leaves the queue's removals answered", async () => {
  const board = world(finished({ kind: "ready-pr", phase: "running" }));
  board.seed([]);
  board.host.queues.holdRefusal = "HTTP 403";
  await board.pass();
  assert.equal(holdNoteOf(board.stateDir, URL), null);
});

test("HEY-305: a person's hold the host refused is not asked again once the person queues it", async () => {
  const board = world();
  board.host.queues.holdRefusal = "HTTP 403";
  await board.pass();
  board.host.queues.holdRefusal = null;
  board.seed([...AT_2328, PERSON_QUEUED]);
  await sweepMergeHolds(board.ctx);
  assert.deepEqual(board.host.queues.holds.splice(0).filter(({ on }) => on), [], "it is not asked again");
  assert.deepEqual(readHolds(board.stateDir), {});
});

test("HEY-305: a person who drafts it while the label is being lifted keeps the record, and the label goes back", async () => {
  const board = world(finished({ kind: "ready-pr", phase: "running" }));
  board.seed([]);
  await board.pass();
  board.set([finished({ kind: "reviewed" })]);
  const hold = board.host.holdFromQueue!.bind(board.host);
  board.host.holdFromQueue = async (url, on) => {
    board.host.holdFromQueue = hold;
    board.seed(AT_2328);
    await watchPersonHolds(board.ctx, [finished({ kind: "reviewed" })]);
    return hold(url, on);
  };
  await sweepMergeHolds(board.ctx);
  assert.equal(readHolds(board.stateDir)[URL]?.person?.by, "DanBeckDev");
  assert.deepEqual(await board.pass(), [{ url: URL, on: false }, { url: URL, on: true }]);
});

test("HEY-305: the label of a pull request removed three times stays when a person held it too and lets go", async () => {
  const removed = { head: HEAD, step: "held", removals: 3, held: true } as const;
  const card = { head: HEAD, step: "named", removals: 3, note: LINE, holding: { before: removed } } as const;
  const board = world(finished({ kind: "ready-pr", queueHeads: { [URL]: card } }));
  await board.pass();
  board.seed([...AT_2328, PERSON_READIED]);
  assert.deepEqual(await board.pass(), []);
});

test("HEY-305: the board asks for no update of a pull request a person holds, or whose hold it cannot read", async () => {
  const board = world();
  assert.deepEqual(await askUpdate(board.ctx, URL, HEAD), { kind: "refused", reason: "held by DanBeckDev (taken out of the merge queue at 2026-12-22T23:28:08Z)" });
  board.host.seedPull(REPO, 2603, { record: null });
  assert.deepEqual(await askUpdate(board.ctx, URL, HEAD), { kind: "refused", reason: "whether a person holds it could not be read" });
  assert.deepEqual(board.host.calls.filter((call) => call.startsWith("updateBranch")), []);
});

test("HEY-305: a merged pull request's hold is dropped, and an unreadable record refuses the arm bot", async () => {
  const board = world();
  await board.pass();
  board.host.seedPull(REPO, 2603, { state: "merged" });
  board.set([]);
  await board.pass();
  assert.deepEqual(readHolds(board.stateDir), {});
  writeFileSync(mergeHoldsPath(board.stateDir), "not json");
  assert.equal(askRefusal(board.stateDir, URL), "the record of held pull requests cannot be read");
});

test("HEY-305: the watch puts the line on the card of a held pull request, marks it as nothing stuck, asks nothing and merges no base into it", async () => {
  const host = createFakeCodeHost("worker-bot");
  host.seedPull(REPO, 2603, { head: HEAD, queue: { queued: false, removals: [] }, feedback: { reviewDecision: "approved", verdictAtHead: "approved", armed: false, behind: true }, record: { holdEvents: AT_2328 } });
  const fixture = poolFixture({ keys: ["HEY-299"] });
  fixture.store.set(finish(fixture.store.get(), "HEY-299", { outcome: { kind: "ready-pr", prs: [PR] }, now: 0 }));
  await fixture.restart({ codeHost: host }).watchFeedback();
  const entry = fixture.entry("HEY-299") as Entry;
  assert.equal(entry.queueHeads?.[URL]?.note, LINE);
  assert.deepEqual([entry.pullHeads?.[URL]?.unmergedSince, entry.pullHeads?.[URL]?.unarmedSince], [undefined, undefined]);
  assert.deepEqual(host.calls.filter((call) => /^(updateBranch|requestStackMerge)/.test(call)), []);
});
