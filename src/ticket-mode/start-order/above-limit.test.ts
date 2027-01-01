/** HEY-679: with every place taken, one round on an open pull request starts above the limit, and no more */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { markStarting } from "../queue/queue-transitions.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import type { Pass } from "./above-limit.types.ts";

const PULL = { repo: "atomaut", url: "https://github.com/hey-proxie/atomaut/pull/1" };
const ROUND: Partial<Entry> = { review: [PULL], feedback: "rename it" };
const LIVE: Partial<Entry> = { phase: "running" };
const EXTRA: Partial<Entry> = { ...ROUND, phase: "running", aboveLimit: true };

/** A run of ticket `key` that can start, changed by `over`. */
const run = (key: string, over: Partial<Entry> = {}): Entry => ({
  ticket: { key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Todo", statusOrder: 0, team: "HEY", project: null, priority: 3 },
  repos: [], model: "opus", effort: "high", phase: "queued", queuedAt: 1, blockers: [], blockersReadAt: 0, paths: [], ...over,
}) as Entry;

const boardOf = (entries: readonly Entry[], over: Partial<Queue> = {}): Queue => ({ ...emptyQueue(1), paused: false, entries, ...over });
const keyAndMark = ({ ticket, aboveLimit }: Entry): [string, true | undefined] => [ticket.key, aboveLimit];
const started = (queue: Queue, given: Partial<Parameters<typeof nextStarts>[1]> = {}): [string, true | undefined][] => {
  const chosen = nextStarts(queue, { load: 0, cores: 4, ...given });
  return chosen.map(keyAndMark);
};
const isNotFirstRound = ({ ticket }: Entry): boolean => ticket.key !== "FIRST-ROUND";
const isNeverFit = (): boolean => false;

const FULL = [run("SEAT", LIVE), run("NEW"), run("FIRST-ROUND", ROUND), run("SECOND-ROUND", ROUND)];

test("HEY-679: with every place taken one waiting round starts above the limit, and a second does not", () => {
  const full = boardOf(FULL);
  assert.deepEqual(started(full), [["FIRST-ROUND", true]]);
  const taken = boardOf([run("SEAT", LIVE), run("FIRST-ROUND", EXTRA), run("NEW"), run("SECOND-ROUND", ROUND)]);
  assert.deepEqual(started(taken), []);
});

test("HEY-679: none starts above the limit while the board is paused or the load is above the cores", () => {
  const paused = boardOf(FULL, { paused: true });
  const full = boardOf(FULL);
  assert.deepEqual(started(paused), []);
  assert.deepEqual(started(full, { load: 5 }), []);
});

test("HEY-679: the round above the limit must fit the host, and the next one that fits takes the place", () => {
  const full = boardOf(FULL);
  assert.deepEqual(started(full, { fits: isNeverFit }), []);
  assert.deepEqual(started(full, { fits: isNotFirstRound }), [["SECOND-ROUND", true]]);
});

testEach("HEY-679: nothing but a round starts above the limit", [
  { name: "a new ticket", over: {} },
  { name: "a talk session", over: { ...ROUND, talk: true } },
  { name: "a plan's next step", over: { steps: [{ step: 1, prs: [PULL.url] }] as unknown as Entry["steps"] } },
], ({ over }) => {
  const full = boardOf([run("SEAT", LIVE), run("OTHER", over)]);
  assert.deepEqual(started(full), []);
});

testEach("HEY-679: the extra place is free", [
  { name: "beside a woken run over the limit, which did not start there", entries: [run("SEAT", LIVE), run("WOKEN", LIVE)] },
  { name: "once the run that started there has ended", entries: [run("SEAT", LIVE), run("DONE", { ...EXTRA, phase: "finished" })] },
  { name: "once the run that started there has ended, a woken run still over the limit", entries: [run("SEAT", LIVE), run("WOKEN", LIVE), run("DONE", { ...EXTRA, phase: "finished" })] },
  { name: "once the board is back at its limit, its run still live", entries: [run("WAS-EXTRA", EXTRA)] },
], ({ entries }) => {
  const full = boardOf([...entries, run("ROUND", ROUND)]);
  assert.deepEqual(started(full), [["ROUND", true]]);
});

test("HEY-679: a spent Claude allowance holds the round above the limit, as it holds every start", () => {
  const spent = boardOf(FULL, { allowance: { text: "spent", until: 100 } });
  assert.deepEqual(started(spent, { now: 2 }), []);
});

test("HEY-679: a round given a free place is not marked, whatever an earlier start of it was", () => {
  const free = boardOf([run("ROUND", { ...ROUND, aboveLimit: true })]);
  assert.deepEqual(started(free), [["ROUND", undefined]]);
});

test("HEY-679: no round starts above the limit while a due short run waits, so the next free place is its own", () => {
  const full = boardOf(FULL);
  assert.deepEqual(started(full, { isShortRunWaiting: true }), []);
});

testEach("HEY-679: a talk session keeps its turn", [
  { name: "ahead of every round, none starts above the limit", talkPriority: 2, roundPriority: 3, expected: [] },
  { name: "behind a round, the round starts", talkPriority: 4, roundPriority: 2, expected: [["OTHER", true]] },
], ({ talkPriority, roundPriority, expected }) => {
  const talk = run("TALK", { ...ROUND, talk: true });
  const round = run("OTHER", ROUND);
  const full = boardOf([run("SEAT", LIVE), { ...talk, ticket: { ...talk.ticket, priority: talkPriority } }, { ...round, ticket: { ...round.ticket, priority: roundPriority } }]);
  assert.deepEqual(started(full, { fits: ({ ticket }) => ticket.key !== "TALK" }), expected);
});

test("HEY-679: the next start of a run drops the mark of an earlier one", () => {
  const queue = boardOf([run("ROUND", { ...ROUND, aboveLimit: true })]);
  assert.equal(markStarting(queue, "ROUND", { now: 2 }).entries[0].aboveLimit, undefined);
  assert.equal(markStarting(queue, "ROUND", { now: 2, aboveLimit: true }).entries[0].aboveLimit, true);
});

/** What the board's log was given while `pass` ran. */
async function logOfPass(pass: Pass): Promise<string[]> {
  const { write } = process.stderr;
  try {
    return await linesWritten(pass);
  } finally {
    process.stderr.write = write;
  }
}

/** Replace the board's log with a list while `pass` runs, and give that list. The caller puts the log back. */
async function linesWritten(pass: Pass): Promise<string[]> {
  const written: string[] = [];
  process.stderr.write = ((line: string) => {
    written.push(line);
    return true;
  }) as typeof process.stderr.write;
  await pass();
  return written;
}

test("HEY-679: the pool marks the run it starts above the limit, logs it, and starts no new ticket until it is back under", async () => {
  const made = poolFixture({ keys: ["NBF-1", "NBF-2", "NBF-3"], max: 1 });
  const change = (key: string, over: Partial<Entry>): void => {
    const queue = made.store.get();
    made.store.set({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === key ? { ...entry, repos: ["nbl-ui-netbox"], ...over } : entry)) });
  };
  change("NBF-1", LIVE);
  change("NBF-3", { review: [{ repo: "nbl-ui-netbox", url: "https://github.com/a11ign/nbl-ui-netbox/pull/1" }], feedback: "rename it" });
  const written = await logOfPass(() => made.restart({}).tick());
  const round = made.store.get().entries.find(({ ticket }) => ticket.key === "NBF-3");
  assert.deepEqual([round?.phase, round?.aboveLimit], ["running", true]);
  assert.deepEqual(written.filter((line) => line.includes("above the limit")), ["ticket:serve: NBF-3: started above the limit of 1, as its pull request is open and every place is taken\n"]);
  change("NBF-1", { phase: "finished" });
  await made.restart({}).tick();
  assert.equal(made.store.get().entries.find(({ ticket }) => ticket.key === "NBF-2")?.phase, "queued");
});
