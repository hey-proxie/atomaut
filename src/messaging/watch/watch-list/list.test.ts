import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createFakeProvider } from "../../providers/fake-provider.ts";
import type { WatchReader } from "../../watch.types.ts";
import { runWatch } from "../pass.ts";
import { WATCHED } from "../sources.ts";
import { clock, freshLedger, listOver, MESSAGE, world } from "../watch-list.test.support.ts";
import type { WatchThing, WatchThingRef } from "./kinds.types.ts";
import { foldWatches } from "./ledger-fold.ts";
import { createWatchList } from "./list.ts";

/**
 * A list over `states`, asked to add `entry`: the list, its ledger and what `add` said.
 * @param states the states the readers answer with
 * @param entry the thing to add, with the ref of the message that asks for it
 * @param entry.kind the kind of thing, such as pr or row
 * @param entry.id the thing's number or name
 * @param entry.ref the ref of the chairman's message that asks for it
 */
async function addOver(states: Record<string, string>, entry: WatchThingRef) {
  const { ledger, watches } = listOver(states);
  const added = await watches.add(entry);
  return { ledger, watches, added };
}

/**
 * @param ledger the ledger to count in
 * @returns how many `watch` lines the ledger holds
 */
const watchLines = (ledger: ReturnType<typeof freshLedger>): number => ledger.read().filter((line) => line.direction === "watch").length;

describe("add records a watch once, and list shows it", () => {
  test("POSITIVE CONTROL: a pull request is added with a message the ledger holds, and is listed with the message that asked", async () => {
    const { ledger, watches, added } = await addOver({ "pr:3333": "open" }, { kind: "pr", id: "3333", ref: MESSAGE });
    assert.equal(added.outcome, "done");
    assert.match(added.say, /watching PR #3333 \(now open\)/);
    assert.deepEqual(watches.list().map(({ thing, label, messageRef }) => ({ thing, label, messageRef })), [{ thing: "pr:3333", label: "PR #3333", messageRef: MESSAGE }]);
    const line = ledger.read().find((entry) => entry.direction === "watch");
    assert.deepEqual([line?.op, line?.thing, line?.messageRef, line?.state, line?.key], ["add", "pr:3333", MESSAGE, "open", undefined], "no `key`: the fold of notifications never sees it");
  });

  test("adding the same thing again writes nothing and says it is already watched", async () => {
    const { ledger, watches } = listOver({ "pr:3333": "open" });
    await watches.add({ kind: "pr", id: "3333", ref: MESSAGE });
    const again = await watches.add({ kind: "pr", id: "3333", ref: MESSAGE });
    assert.equal(again.outcome, "already");
    assert.equal(watchLines(ledger), 1);
  });
});

describe("(4) a message ref the ledger does not hold as an accepted inbound line is refused", () => {
  test("an unknown ref writes nothing and names the ref", async () => {
    const { ledger, watches } = listOver({ "pr:3333": "open" });
    const refused = await watches.add({ kind: "pr", id: "3333", ref: "999" });
    assert.equal(refused.outcome, "refused");
    assert.match(refused.say, /no message from the chairman with ref 999 is in the ledger/);
    assert.equal(watchLines(ledger), 0);
    const retried = await watches.add({ kind: "pr", id: "3333", ref: MESSAGE });
    assert.equal(retried.outcome, "done", "the control: the same add with a held ref goes through");
  });

  test("a ledger line that is NOT an accepted converse message does not stand in for one", async () => {
    const { ledger, watches } = listOver({ "pr:3333": "open" }, { holdsMessage: false });
    ledger.append({ key: "request:a11ign/a11ign#1", status: "sent", messageRef: "77" });
    ledger.append({ direction: "in", messageRef: "78", updateId: 2 });
    for (const ref of ["77", "78"]) {
      const result = await watches.add({ kind: "pr", id: "3333", ref });
      assert.equal(result.outcome, "refused", `ref ${ref}`);
    }
    assert.equal(watchLines(ledger), 0);
  });
});

describe("(5) a thing the readers cannot read is refused at add, not at the first tick", () => {
  test("a pull request the reader has no answer for writes nothing and says why", async () => {
    const { ledger, watches, added: refused } = await addOver({ "pr:3333": "open" }, { kind: "pr", id: "4040", ref: MESSAGE });
    assert.equal(refused.outcome, "refused");
    assert.match(refused.say, /PR #4040 cannot be read, so it was not watched: .*404/);
    assert.equal(watchLines(ledger), 0);
    assert.deepEqual(watches.list(), []);
  });

  test("a kind that is not watchable and an id of the wrong shape are refused before any read", async () => {
    const { fixture, watches } = listOver({ "pr:3333": "open" });
    const person = await watches.add({ kind: "person", id: "dan", ref: MESSAGE });
    assert.match(person.say, /"person" is not something that can be watched/);
    const badPr = await watches.add({ kind: "pr", id: "abc", ref: MESSAGE });
    assert.match(badPr.say, /"abc" is not the id of a pr/);
    const badUnit = await watches.add({ kind: "unit", id: "--now", ref: MESSAGE });
    assert.match(badUnit.say, /not the id of a unit/);
    assert.deepEqual(fixture.asked, [], "nothing was read for a thing that could not be a thing");
  });

  test("a thing already in its final state is refused: nothing will change, so there is nothing to watch", async () => {
    const { ledger, watches } = listOver({ "pr:1": "merged", "row:2": "closed", "pr:3": "closed", "row:4": "open" });
    for (const [kind, id, state] of [["pr", "1", "merged"], ["row", "2", "closed"], ["pr", "3", "closed"]]) {
      await assertRefusedAsEnded(watches, { kind, id }, new RegExp(`already ${state}`));
    }
    assert.equal(watchLines(ledger), 0);
    const openRow = await watches.add({ kind: "row", id: "4", ref: MESSAGE });
    assert.equal(openRow.outcome, "done", "the control: an open row is watched");
  });

  test("a run that has already concluded is still refused, whatever its conclusion: nothing will change", async () => {
    const { ledger, watches } = listOver({ "run:9": "success", "run:10": "failure", "run:11": "cancelled", "run:12": "in_progress" });
    for (const [id, conclusion] of [["9", "success"], ["10", "failure"], ["11", "cancelled"]]) {
      await assertRefusedAsEnded(watches, { kind: "run", id }, new RegExp(`Run ${id} is already ${conclusion}`));
    }
    assert.equal(watchLines(ledger), 0);
    const openRun = await watches.add({ kind: "run", id: "12", ref: MESSAGE });
    assert.equal(openRun.outcome, "done", "the control: the same add for a run still going is accepted");
  });
});

describe("(7) a run in progress can be watched, and ends with its conclusion", () => {

  test("a run in progress is added and listed, its move to in_progress is told, and its conclusion is told ONCE, after which it leaves the list", async () => {
    const { fixture, provider, watches, tick } = tickingOver({ "run:36891064128": "queued" });
    const added = await watches.add({ kind: "run", id: "36891064128", ref: MESSAGE });
    assert.equal(added.outcome, "done");
    assert.match(added.say, /watching Run 36891064128 \(now queued\)/);
    assert.deepEqual(watches.list().map(({ thing }) => thing), ["run:36891064128"], "the control for the empty list below");

    fixture.states["run:36891064128"] = "in_progress";
    await tick();
    assert.deepEqual(provider.sent.map(({ text }) => text.split("\n", 1)[0]), ["Run 36891064128: now in_progress"]);
    assert.equal(watches.list().length, 1, "a status is not an end: it is still listed");

    fixture.states["run:36891064128"] = "failure";
    await tick();
    assert.deepEqual(provider.sent.map(({ text }) => text.split("\n", 1)[0]), ["Run 36891064128: now in_progress", "Run 36891064128: now failure"]);
    assert.deepEqual(watches.list(), [], "gone from list once its conclusion was told");

    fixture.asked.length = 0;
    await tick();
    await tick();
    assert.equal(provider.sent.length, 2, "one final telling and no second: the end is derived from the conclusion, not from the run having been seen to end");
    assert.deepEqual(fixture.asked, [], "and it is no longer even read");
  });

  test("every conclusion GitHub names ends a watch, and no status does", async () => {
    const conclusions = ["success", "failure", "cancelled", "skipped", "neutral", "timed_out", "action_required", "stale", "startup_failure"];
    for (const conclusion of conclusions) {
      const { watches } = await movedFromInProgress(conclusion);
      assert.deepEqual(watches.list(), [], conclusion);
    }
    for (const status of ["queued", "waiting"]) await assertDoesNotEnd(status);
  });
});

describe("(6) remove ends a watch without a message", () => {
  test("a listed watch is removed, the list shows it gone, and the removal wrote a line with no `key`", async () => {
    const { ledger, watches } = listOver({ "pr:3333": "open", "unit:fleet-watch.service": "active" });
    await watches.add({ kind: "pr", id: "3333", ref: MESSAGE });
    await watches.add({ kind: "unit", id: "fleet-watch.service", ref: MESSAGE });
    assert.equal(watches.list().length, 2, "the control for the empty list below");
    const removed = watches.remove({ kind: "pr", id: "3333" });
    assert.equal(removed.outcome, "done");
    assert.match(removed.say, /Nothing was sent/);
    assert.deepEqual(watches.list().map(({ thing }) => thing), ["unit:fleet-watch.service"]);
    const line = ledger.read().findLast((entry) => entry.direction === "watch");
    assert.deepEqual([line?.op, line?.thing, line?.key, line?.status], ["remove", "pr:3333", undefined, undefined], "a ledger line the core never counts as a send");
    assert.equal(ledger.read().filter((entry) => entry.status === "sent").length, 0);
  });

  test("removing what is not watched is refused and writes nothing", async () => {
    const { ledger, watches } = listOver({});
    assert.equal(watches.remove({ kind: "pr", id: "5" }).outcome, "refused");
    assert.equal(watchLines(ledger), 0);
  });

  test("a thing removed and added again is watched afresh from the state it is in now", async () => {
    const { fixture, watches, ledger } = listOver({ "pr:3333": "open" });
    await watches.add({ kind: "pr", id: "3333", ref: MESSAGE });
    watches.remove({ kind: "pr", id: "3333" });
    fixture.states["pr:3333"] = "draft";
    await watches.add({ kind: "pr", id: "3333", ref: MESSAGE });
    assert.equal(foldWatches(ledger.read()).get("pr:3333")?.active, true);
    assert.equal(watches.list().length, 1);
  });
});

async function assertRefusedAsEnded(watches: ReturnType<typeof createWatchList>, thing: WatchThing, said: RegExp) {
  const refused = await watches.add({ ...thing, ref: MESSAGE });
  assert.equal(refused.outcome, "refused");
  assert.match(refused.say, said);
}

async function assertDoesNotEnd(status: string) {
  const { provider, watches } = await movedFromInProgress(status);
  assert.equal(provider.sent.length, 1, `the control: ${status} is a change and is told`);
  assert.equal(watches.list().length, 1, `${status} is not an end`);
}

async function movedFromInProgress(state: string) {
  const ticking = tickingOver({ "run:5": "in_progress" });
  await ticking.watches.add({ kind: "run", id: "5", ref: MESSAGE });
  ticking.fixture.states["run:5"] = state;
  await ticking.tick();
  return ticking;
}

function tickingOver(states: Record<string, string>) {
  const fixture = world(states);
  const ledger = freshLedger();
  const provider = createFakeProvider();
  const watches = createWatchList({ ledger, readers: fixture.readers, now: clock });
  const tick = () => runWatch({ milestonesPath: null, failureLogPath: null, github: {} as WatchReader, provider, ledger, now: clock, repo: "a11ign/a11ign", summary: null, watchReaders: fixture.readers, sources: [WATCHED] });
  return { fixture, provider, watches, tick };
}
