/**
 * HEY-69: the drain that delivers a queued chat message as soon as the liaison is free, over an injected herdr and delivery and a temp queue file.
 *
 * The delivery's own modules read the project's declaration when imported: CI names a fixture project in `AGENT_ORG_HOST`, else the primary checkout's is
 * used where this host keeps it.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import type { DrainDeps } from "./seat-drain.ts";

const HOST_FILE = join(homedir(), "repos", "a11y-witness", ".agent-org", "host.json");
if (!process.env.AGENT_ORG_HOST && existsSync(HOST_FILE)) process.env.AGENT_ORG_HOST = HOST_FILE;
const { createSeatDrain } = await import("./seat-drain.ts");
const { queueHandoff, readHandoffs } = await import("./wake/seat-reset.ts");
const { deliverHandoffs } = await import("./wake/session-endings.ts");

const scratch = mkdtempSync(join(tmpdir(), "seat-drain-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let nextDir = 0;

/** The tick's own delivery, typing into a herdr that only records each call in `calls`. */
const recordingDelivery = (calls: string[][]): typeof deliverHandoffs => (...[handoffs, agents, roster, options]) =>
  deliverHandoffs(handoffs, agents, roster, { ...options, run: (args) => { calls.push(args); return ""; }, sleep: () => {}, contextRoot: scratch });

const IDLE = [{ label: "liaison", status: "idle" }, { label: "ceo", status: "idle" }];

/** A queue holding one real order for the liaison and one for ceo, and a drain over it whose wait ends as `herdr` says, with `deps` in place of the rest. */
function harness({ herdr = async () => {}, ...deps }: DrainDeps = {}) {
  nextDir += 1;
  const queuePath = join(scratch, `run-${nextDir}`, "queue");
  const mine = queueHandoff(queuePath, { session: "liaison", prompt: "the chairman's message", decision: true });
  const theirs = queueHandoff(queuePath, { session: "ceo", prompt: "for somebody else", decision: true });
  const waits: { args: string[]; timeoutMs: number; }[] = [];
  const delivered: { handoffs: string[]; queuePath: string | undefined; }[] = [];
  const logs: string[] = [];
  const drain = createSeatDrain({
    herdr: (args, timeoutMs, until) => { waits.push({ args, timeoutMs }); return herdr(args, timeoutMs, until); },
    agents: () => IDLE,
    pause: () => null,
    deliver: (...[handoffs, , , options]) => {
      delivered.push({ handoffs: handoffs.map((handoff) => handoff.id), queuePath: options?.queuePath });
      return { sent: ["liaison <- handoff"], refused: [], settled: [], goneSeats: new Map(), ids: [], busied: new Set() };
    },
    log: (line) => logs.push(line),
    ...deps,
  });
  return { drain, queuePath, mine, theirs, waits, delivered, logs };
}

test("a wait that ends delivers the waited seat's entries and no other seat's", async () => {
  const run = harness();
  await run.drain("liaison", run.queuePath);
  assert.deepEqual(run.delivered, [{ handoffs: [run.mine.id], queuePath: run.queuePath }]);
  assert.deepEqual(run.logs, ["messaging: liaison <- handoff"]);
});

test("the wait is herdr's own, for idle or done, bounded at ten minutes, with the child outliving herdr's bound", async () => {
  const run = harness();
  await run.drain("liaison", run.queuePath);
  assert.deepEqual(run.waits, [{ args: ["--session", "org", "agent", "wait", "liaison", "--until", "idle", "--until", "done", "--timeout", "600000"], timeoutMs: 605_000 }]);
});

test("the tick's own delivery, over a recording herdr, types the order into the free seat and takes it off the queue", async () => {
  const calls: string[][] = [];
  const run = harness({
    agents: () => IDLE,
    unavailable: () => null,
    deliver: recordingDelivery(calls),
  });
  await run.drain("liaison", run.queuePath);
  const typed = calls.filter((args) => args[3] === "prompt" && !args[5].startsWith("/"));
  assert.deepEqual(typed.map((args) => args[4]), ["liaison"]);
  assert.match(typed[0][5], /the chairman's message/);
  assert.deepEqual(readHandoffs(run.queuePath).map((entry) => entry.id), [run.theirs.id]);
});

test("a seat that cannot answer is not typed into, and its order stays queued for the tick", async () => {
  const calls: string[][] = [];
  const run = harness({
    unavailable: (label) => `"${label}" is out of usage allowance`,
    deliver: recordingDelivery(calls),
  });
  await run.drain("liaison", run.queuePath);
  assert.deepEqual(calls, []);
  assert.deepEqual(readHandoffs(run.queuePath).map((entry) => entry.id), [run.mine.id, run.theirs.id]);
  assert.match(run.logs.join("\n"), /out of usage allowance/);
});

test("a wait that times out or a herdr that fails delivers nothing and says one line", async () => {
  const run = harness({ herdr: async () => { throw new Error("timed out\nand more"); } });
  await run.drain("liaison", run.queuePath);
  assert.deepEqual(run.delivered, []);
  assert.deepEqual(run.logs, ["messaging: the order queued for liaison was not delivered early, so the next work:tick delivers it: timed out"]);
});

test("a roster herdr will not give delivers nothing and says one line", async () => {
  const run = harness({ agents: () => null });
  await run.drain("liaison", run.queuePath);
  assert.deepEqual(run.delivered, []);
  assert.equal(run.logs.length, 1);
});

test("a second call while a wait runs starts no second wait; one after it has ended does", async () => {
  let end = () => {};
  const run = harness({ herdr: () => new Promise<void>((resolve) => { end = resolve; }) });
  const first = run.drain("liaison", run.queuePath);
  await run.drain("liaison", run.queuePath);
  assert.equal(run.waits.length, 1);
  end();
  await first;
  assert.equal(run.delivered.length, 1);
  const third = run.drain("liaison", run.queuePath);
  assert.equal(run.waits.length, 2);
  end();
  await third;
});

test("the wait ends with the caller's `until`, so it never outlives the listener, and then nothing is delivered", async () => {
  const run = harness({ herdr: (_args, _timeoutMs, until) => new Promise((done, fail) => {
    if (until === undefined) done(undefined);
    until?.addEventListener("abort", () => fail(new Error("aborted")));
  }) });
  const ending = new AbortController();
  const drained = run.drain("liaison", run.queuePath, ending.signal);
  ending.abort();
  await drained;
  assert.deepEqual(run.delivered, []);
  assert.equal(run.logs.length, 1);
});

test("an account at its limit is seen as a tick sees it, over every seat on the roster, and nothing is typed", async () => {
  const calls: string[][] = [];
  const asked: string[][] = [];
  const run = harness({
    pause: (labels) => { asked.push([...labels]); return { limitedUntil: Date.now() + 60_000, seenOn: "ceo", text: "limit reached" }; },
    deliver: recordingDelivery(calls),
  });
  await run.drain("liaison", run.queuePath);
  assert.deepEqual(asked, [["liaison", "ceo"]]);
  assert.deepEqual(calls, []);
  assert.deepEqual(readHandoffs(run.queuePath).map((entry) => entry.id), [run.mine.id, run.theirs.id]);
});
