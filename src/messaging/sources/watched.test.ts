// @ts-check
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { createLedger } from "../ledger/ledger.ts";
import { createFakeProvider } from "../providers/fake-provider.ts";
import { normalizeEvent } from "../watch/event.ts";
import { runWatch } from "../watch/pass.ts";
import { WATCHED } from "../watch/sources.ts";
import { activeWatches } from "../watch/watch-list/ledger-fold.ts";
import { createWatchList } from "../watch/watch-list/list.ts";
import { unreadGithub } from "./requests-fixture.ts";
import { observeWatched } from "./watched.ts";
import type { Clock, LedgerOptions, NextNumber } from "./watched.types.ts";

const TRACKER = "a11ign/a11ign";
/** The ref of a message the ledger took in from the chairman. */
const MESSAGE = "45";

const scratch = mkdtempSync(join(tmpdir(), "messaging-watch-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
/** Counts up from one, for the file name of each scratch ledger. */
function countingFromOne(): NextNumber {
  let count = 0;
  return () => { count += 1; return count; };
}
const nextFile = countingFromOne();

const clock = { at: Date.parse("2026-10-04T12:00:00Z") };
const MINUTE = 60_000;
const now = () => clock.at;
/** A tick is two minutes of the clock, as the unit runs. */
const advance = () => { clock.at += 2 * MINUTE; };

/**
 * Watches each `[kind, id]` from the chairman's message, in order.
 * @param watches the watch list the things are added to
 * @param things the `[kind, id]` pairs to watch
 */
async function watchAll(watches: ReturnType<typeof setup>["watches"], things: [string, string][]) {
  for (const [kind, id] of things) await watches.add({ kind, id, ref: MESSAGE });
}

/** @param states a world with a ledger, a provider and a watch list over them */
function setup(states: Record<string, string>) {
  const fixture = world(states);
  const ledger = freshLedger(now);
  const provider = createFakeProvider();
  const watches = createWatchList({ ledger, readers: fixture.readers, now });
  const tick = async () => {
    advance();
    return runWatch({ milestonesPath: null, failureLogPath: null, github: unreadGithub(), provider, ledger, now, repo: TRACKER, summary: null, watchReaders: fixture.readers, sources: [WATCHED] });
  };
  return { fixture, ledger, provider, watches, tick };
}

/**
 * A ledger file of its own, holding the chairman's accepted message `MESSAGE` as the listener writes it. The clock is the test's, so a tick is a number.
 * @param now the clock the ledger stamps its lines with
 * @param options the choices for the ledger
 * @param options.holdsMessage whether the ledger already holds the chairman's message, true by default
 */
function freshLedger(now: Clock, { holdsMessage = true }: LedgerOptions = {}) {
  const ledger = createLedger({ path: join(scratch, `ledger-${nextFile()}.jsonl`), now });
  if (holdsMessage) ledger.append({ direction: "in", origin: "converse", messageRef: MESSAGE, updateId: 1 });
  return ledger;
}

/** A read this test never makes: it throws if asked. */
const unused = async () => { throw new Error("not a read this test makes"); };

/**
 * The vocabulary's readers over a table of states, keyed `row:<n>`, `pr:<n>`, `run:<n>`, `unit:<name>`. A thing not in the table THROWS, as a reader that cannot
 * answer does, and `asked` says what was read so an empty result is shown to have come from a source that looked.
 * @param states the state of each thing by its key, where a key not in it throws when read
 */
function world(states: Record<string, string>) {
  const asked: string[] = ([]);
  const read = (thing: string): string => {
    asked.push(thing);
    if (states[thing] === undefined) throw new Error(`HTTP 404: no ${thing}`);
    return states[thing];
  };
  const readers = {
    issue: async (number: number) => ({ number, state: read(`row:${number}`), labels: ([]) }),
    pr: async (number: number) => ({ number, state: read(`pr:${number}`), review: "none" }),
    run: async (id: number) => ({ status: "completed", conclusion: read(`run:${id}`) }),
    unit: async (name: string) => ({ state: read(`unit:${name}`) }),
    ready: unused, open: unused, lastMerge: unused, comment: unused, fleet: unused, gate: unused, release: unused,
  };
  return { states, asked, readers };
}

describe("(1) a watched pull request changing state yields ONE event", () => {
  test("add a PR, move it, and the next tick sends one line carrying the new state and a link", async () => {
    const { fixture, provider, watches, tick } = setup({ "pr:3333": "open" });
    const added = await watches.add({ kind: "pr", id: "3333", ref: MESSAGE });
    assert.equal(added.outcome, "done");
    fixture.states["pr:3333"] = "closed";
    const result = await tick();
    assert.deepEqual(result.decisions, [{ key: "watch:pr:3333", action: "sent" }]);
    assert.equal(provider.sent.length, 1, "the non-empty control for (2)");
    assert.equal(provider.sent[0].text, `PR #3333: now closed\nhttps://github.com/${TRACKER}/pull/3333`);
    assert.equal(provider.sent[0].silent, false, "it is news");
  });

  test("the event the source offers is a valid `watch` event, keyed by the thing and declaring the state", async () => {
    const { fixture, ledger, watches } = setup({ "row:3418": "open" });
    await watches.add({ kind: "row", id: "3418", ref: MESSAGE });
    fixture.states["row:3418"] = "closed";
    const { events, cannotAsk } = await observeWatched({ lines: ledger.read(), readers: fixture.readers, now, repo: TRACKER });
    assert.deepEqual(cannotAsk, []);
    const event = normalizeEvent(events[0]);
    assert.deepEqual([event.key, event.kind, event.state, event.text, event.resolved, event.firstSeenAt], ["watch:row:3418", "watch", "closed", "Row #3418: now closed", false, clock.at]);
  });

  test("each further change is its own line: open, then closed, then merged would be three, here a unit going active, failed, active is three", async () => {
    const { fixture, provider, watches, tick } = setup({ "unit:fleet-watch.service": "active" });
    await watches.add({ kind: "unit", id: "fleet-watch.service", ref: MESSAGE });
    for (const next of ["failed", "active"]) {
      fixture.states["unit:fleet-watch.service"] = next;
      await tick();
    }
    assert.deepEqual(provider.sent.map(({ text }) => text), ["Unit fleet-watch.service: now failed", "Unit fleet-watch.service: now active"]);
  });
});

describe("(2) no change yields none", () => {
  test("many ticks over an unchanged PR send nothing, and the PR WAS read each time", async () => {
    const { fixture, provider, watches, tick } = setup({ "pr:3333": "open" });
    await watches.add({ kind: "pr", id: "3333", ref: MESSAGE });
    fixture.asked.length = 0;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = await tick();
      assert.deepEqual(result.decisions, []);
    }
    assert.equal(provider.sent.length, 0);
    assert.deepEqual(fixture.asked, ["pr:3333", "pr:3333", "pr:3333"], "an empty answer from a source that never asked would pass; this one asked");
  });

  test("a change that is undone before a tick is not told: the state is compared, not the fact that it moved", async () => {
    const { fixture, provider, watches, tick } = setup({ "pr:3333": "open" });
    await watches.add({ kind: "pr", id: "3333", ref: MESSAGE });
    fixture.states["pr:3333"] = "closed";
    fixture.states["pr:3333"] = "open";
    await tick();
    assert.equal(provider.sent.length, 0);
  });

  test("no watches means no reads at all", async () => {
    const { fixture, provider, tick } = setup({ "pr:3333": "open" });
    await tick();
    assert.deepEqual([fixture.asked, provider.sent], [[], []]);
  });
});

describe("(3) reaching a final state yields one final event, and the watch is gone from `list`", () => {
  test("a PR that merges is told once, leaves the list, and the next ticks tell nothing and read nothing", async () => {
    const { fixture, provider, watches, tick } = setup({ "pr:3333": "open" });
    await watches.add({ kind: "pr", id: "3333", ref: MESSAGE });
    assert.equal(watches.list().length, 1, "listed while it is open");
    fixture.states["pr:3333"] = "merged";
    await tick();
    assert.deepEqual(provider.sent.map(({ text }) => text.split("\n", 1)[0]), ["PR #3333: now merged"]);
    assert.deepEqual(watches.list(), [], "gone from list once its final state was told");
    fixture.asked.length = 0;
    await tick();
    await tick();
    assert.equal(provider.sent.length, 1, "the second tick would tell again if removal on a final state were deleted");
    assert.deepEqual(fixture.asked, [], "and it is no longer even read");
  });

  test("the watch stays listed until the final state was TOLD: a send that failed is offered again, then ends", async () => {
    const { fixture, provider, watches, tick } = setup({ "row:3418": "open" });
    await watches.add({ kind: "row", id: "3418", ref: MESSAGE });
    fixture.states["row:3418"] = "closed";
    provider.failNext(new Error("telegram is down"));
    await tick();
    assert.equal(provider.sent.length, 0);
    assert.equal(watches.list().length, 1, "observed but not told: still watched");
    await tick();
    assert.deepEqual(provider.sent.map(({ text }) => text.split("\n", 1)[0]), ["Row #3418: now closed"]);
    assert.deepEqual(watches.list(), []);
  });

  test("a PR closed without merging is final too; a unit has no final state and is still asked after the same ticks", async () => {
    const { fixture, provider, watches, tick } = setup({ "pr:1": "open", "unit:u.service": "active" });
    await watchAll(watches, [["pr", "1"], ["unit", "u.service"]]);
    fixture.states["pr:1"] = "closed";
    fixture.states["unit:u.service"] = "inactive";
    await tick();
    await tick();
    assert.equal(provider.sent.length, 2);
    assert.deepEqual(watches.list().map(({ thing }) => thing), ["unit:u.service"]);
  });

  test("a thing added again after it ended is watched again only if it is not still in its final state", async () => {
    const { fixture, watches, tick } = setup({ "pr:1": "open" });
    await watches.add({ kind: "pr", id: "1", ref: MESSAGE });
    fixture.states["pr:1"] = "merged";
    await tick();
    const again = await watches.add({ kind: "pr", id: "1", ref: MESSAGE });
    assert.equal(again.outcome, "refused");
  });
});

describe("a thing that cannot be read is cannot-ask: it stays watched and the others are read", () => {
  test("a thrown read is named and tells nothing, and the readable watch beside it still reports", async () => {
    const { fixture, ledger, watches } = setup({ "pr:1": "open", "pr:2": "open" });
    await watches.add({ kind: "pr", id: "1", ref: MESSAGE });
    await watches.add({ kind: "pr", id: "2", ref: MESSAGE });
    delete fixture.states["pr:1"];
    fixture.states["pr:2"] = "closed";
    const logged: string[] = ([]);
    const { events, cannotAsk } = await observeWatched({ lines: ledger.read(), readers: fixture.readers, now, repo: TRACKER, log: (line) => { logged.push(line); } });
    assert.deepEqual(events.map(({ key }) => key), ["watch:pr:2"], "the control: the readable one is told");
    assert.deepEqual(cannotAsk.map(({ source }) => source), ["watch:pr:1"]);
    assert.match(cannotAsk[0].reason, /404/);
    assert.match(logged[0], /cannot-ask watch:pr:1/);
    assert.deepEqual(activeWatches(ledger.read()).map(({ thing }) => thing).toSorted((a, b) => a.localeCompare(b)), ["pr:1", "pr:2"], "neither was dropped");
  });
});

describe("the watcher constructs the source only when it is handed readers", () => {
  test("without `watchReaders` the source reads nothing, even with a watch in the ledger", async () => {
    const { fixture, ledger, provider, watches } = setup({ "pr:3333": "open" });
    await watches.add({ kind: "pr", id: "3333", ref: MESSAGE });
    fixture.states["pr:3333"] = "merged";
    fixture.asked.length = 0;
    await runWatch({ milestonesPath: null, failureLogPath: null, github: unreadGithub(), provider, ledger, now, repo: TRACKER, summary: null, sources: [WATCHED] });
    assert.deepEqual([fixture.asked, provider.sent], [[], []]);
  });
});
