/**
 * HEY-368: A HOLD `disarm` PLACED. No round, commit or review lifts it: only `arm` does, or the pull request merging or closing.
 */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import { AT_2328, HEAD, NEW_HEAD, push, review } from "../../holds/person-hold.fixtures.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Hold } from "./decide.types.ts";
import { askRefusal, holdNoteOf, isPersonHeld, updateRefusal, watchPersonHolds } from "./person.ts";
import { mergeHoldsPath, readHolds, writeHolds } from "./store.ts";
import { sweepMergeHolds } from "./sweep.ts";

const REPO = "hey-proxie/atomaut";
const URL = `https://github.com/${REPO}/pull/2603`;
const PR = { repo: "atomaut", url: URL };
const HAND: Hold = { key: "HEY-299", since: 1, forPerson: true, byHand: { who: null, at: "2026-12-05T23:28:00.000Z" } };

const entry = (phase: string, kind: string | null = null): Entry =>
  ({ ticket: { key: "HEY-299" }, phase, review: [PR], ...(kind !== null && { outcome: { kind, prs: [PR], reason: "r" } }) }) as unknown as Entry;

/** A board whose one run is `first`, with `hold` on record, and a pull request the board itself dequeued; `pass` watches and sweeps, and answers the calls made to the code host's hold. */
function world(hold: Hold = HAND, first: Entry = entry("finished", "ready-pr")) {
  const host = createFakeCodeHost();
  const seed = (record: Partial<PullRecord> = {}) => host.seedPull(REPO, 2603, { record: { head: HEAD, holdEvents: [], ...record } });
  seed();
  let entries = [first];
  const stateDirectory = temporaryDirectory("hand-holds-");
  writeHolds(stateDirectory, { [URL]: hold });
  const context = { codeHost: host, store: { get: () => ({ entries }) as unknown as Queue }, settings: { stateDir: stateDirectory }, ownLogin: { value: null }, now: () => 5 } as unknown as PoolContext;
  return {
    host, ctx: context, stateDir: stateDirectory, seed,
    set: (next: Entry[]) => { entries = next; },
    update: () => updateRefusal(context, URL),
    pass: async () => { await watchPersonHolds(context, entries.filter((each) => each.phase === "finished")); await sweepMergeHolds(context); return host.queues.holds.splice(0); },
  };
}

test("HEY-368: a hand hold survives a sweep, a new reviewed commit, and a round that starts and answers", async () => {
  const board = world();
  assert.deepEqual(await board.pass(), []);
  board.seed({ head: NEW_HEAD, holdEvents: [...AT_2328, push(NEW_HEAD), review(NEW_HEAD)] });
  assert.deepEqual(await board.pass(), []);
  board.set([entry("running")]);
  assert.deepEqual(await board.pass(), []);
  board.set([entry("finished", "reviewed")]);
  assert.deepEqual(await board.pass(), []);
  assert.deepEqual(readHolds(board.stateDir)[URL]?.byHand, HAND.byHand);
});

test("HEY-368: the card, the arm bot and a branch update are told the pull request is held by hand", async () => {
  const board = world();
  assert.equal(holdNoteOf(board.stateDir, URL), "Held by a person (taken out of the merge queue with disarm at 23:28 UTC): the board leaves it until it is armed again with arm");
  const words = "held by a person (taken out of the merge queue with disarm at 2026-12-05T23:28:00.000Z)";
  assert.deepEqual([askRefusal(board.stateDir, URL), isPersonHeld(board.stateDir, URL), await updateRefusal(board.ctx, URL)], [words, true, words]);
});

test("HEY-368: a hand hold the host refused is placed again, though no person holds the pull request on GitHub", async () => {
  const board = world({ ...HAND, refused: true, why: "no" });
  assert.deepEqual(await board.pass(), [{ url: URL, on: true }]);
});

test("HEY-368: a hand hold ends when the pull request closes, and the sweep clears the record and the label", async () => {
  const board = world(HAND, entry("failed"));
  present(board.host.pullAt(URL), "the pull request at the address").state = "closed";
  board.set([]);
  assert.deepEqual(await board.pass(), [{ url: URL, on: false }]);
  assert.deepEqual(readHolds(board.stateDir), {});
});

test("HEY-368: a disarm made while the sweep was lifting keeps its record, and the label is put back", async () => {
  const board = world({ key: "HEY-299", since: 1 }, entry("finished", "reviewed"));
  const original = board.host.holdFromQueue;
  board.host.holdFromQueue = async (url, on) => {
    if (!on) writeHolds(board.stateDir, { [URL]: HAND });
    return original(url, on);
  };
  assert.deepEqual(await board.pass(), [{ url: URL, on: false }]);
  assert.deepEqual(await board.pass(), [{ url: URL, on: true }]);
  assert.deepEqual(readHolds(board.stateDir)[URL]?.byHand, HAND.byHand);
});

test("HEY-368: a hold disarm made is lifted from a run's pull request that closed, so one reopened keeps no label", async () => {
  const board = world(HAND, { ...entry("finished", "ready-pr"), pullStates: { [URL]: "closed" } } as Entry);
  present(board.host.pullAt(URL), "the pull request at the address").state = "closed";
  assert.deepEqual(await board.pass(), [{ url: URL, on: false }]);
  assert.deepEqual(readHolds(board.stateDir), {});
});

test("HEY-368: a branch update is refused while the hold record cannot be read, and an absent record is no hold", async () => {
  const board = world();
  rmSync(mergeHoldsPath(board.stateDir));
  assert.equal(await board.update(), null);
  writeFileSync(mergeHoldsPath(board.stateDir), "{ torn");
  const words = await board.update();
  assert.ok(words?.includes(mergeHoldsPath(board.stateDir)), String(words));
  assert.match(String(words), /cannot be read \(.*JSON/);
});

test("HEY-468: an approved, green pull request under a hand hold is left held by the watch and the sweep, approval or not", async () => {
  const board = world();
  board.seed({ checks: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS", required: true, detailsUrl: null }] });
  assert.deepEqual(await board.pass(), []);
  board.seed({ holdEvents: [review(HEAD)], reviews: [{ author: "reviewer", state: "APPROVED", at: "2026-12-05T23:40:00Z", commit: HEAD, body: "", url: `${URL}#r1` }] });
  assert.deepEqual(await board.pass(), []);
  assert.deepEqual([readHolds(board.stateDir)[URL], board.host.stackMerges.requests], [HAND, []]);
});
