/**
 * HEY-69: the drain that delivers a queued chat message as soon as the liaison is free, over an injected herdr and delivery and a temp queue file.
 *
 * The delivery's own modules read the project's declaration when imported: the test runner lays a fixture host before this file loads (HEY-74).
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { queueHandoff, readHandoffs } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { deliverToSeat } from "../ticket-mode/seat-prompt/seat-delivery.ts";
import { createSeatDrain } from "./seat-drain.ts";
import type { DrainDependencies, HarnessDelivery, HarnessWait } from "./seat-drain.types.ts";

const scratch = mkdtempSync(join(tmpdir(), "seat-drain-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** The real delivery, typing into a herdr that only records each call in `calls`. */
const recordingDelivery = (calls: string[][]): typeof deliverToSeat => (handoffs, agents, options) =>
  deliverToSeat(handoffs, agents, { ...options, run: (arguments_) => { calls.push(arguments_); return ""; }, sleep: () => {}, contextRoot: scratch });

const IDLE = [{ label: "liaison", status: "idle" }, { label: "ceo", status: "idle" }];

/** A queue with one real order for the liaison and one for ceo, and a drain over it whose wait ends as `herdr` says, with `dependencies` in place of the rest. */
function harness({ herdr = async () => {}, ...dependencies }: DrainDependencies = {}) {
  const queuePath = join(mkdtempSync(join(scratch, "run-")), "queue");
  const mine = queueHandoff(queuePath, { session: "liaison", prompt: "the chairman's message", decision: true });
  const theirs = queueHandoff(queuePath, { session: "ceo", prompt: "for somebody else", decision: true });
  const waits: HarnessWait[] = [];
  const delivered: HarnessDelivery[] = [];
  const logs: string[] = [];
  const drain = createSeatDrain({
    herdr: (arguments_, timeoutMs, until) => { waits.push({ args: arguments_, timeoutMs }); return herdr(arguments_, timeoutMs, until); },
    agents: () => IDLE,
    pause: () => null,
    deliver: (handoffs, _agents, options) => {
      delivered.push({ handoffs: handoffs.map((handoff) => handoff.id), queuePath: options.queuePath });
      return { sent: ["liaison <- handoff"], refused: [], ids: [] };
    },
    log: (line) => { logs.push(line); },
    ...dependencies,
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

test("the delivery, over a recording herdr, types the order into the free seat and takes it off the queue", async () => {
  const calls: string[][] = [];
  const run = harness({
    unavailable: () => null,
    deliver: recordingDelivery(calls),
  });
  await run.drain("liaison", run.queuePath);
  const typed = calls.filter((arguments_) => arguments_[3] === "prompt" && !arguments_[5].startsWith("/"));
  assert.deepEqual(typed.map((arguments_) => arguments_[4]), ["liaison"]);
  assert.match(typed[0][5], /the chairman's message/);
  assert.deepEqual(readHandoffs(run.queuePath).map((entry) => entry.id), [run.theirs.id]);
});

test("a seat that cannot answer is not typed into, and its order stays queued", async () => {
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

test("a pause holds a Claude seat unasked, and leaves a Codex reviewer to answer for itself, as on a tick", async () => {
  const asked: string[] = [];
  const paused: DrainDependencies = { pause: () => ({ limitedUntil: Date.now() + 3_600_000, seenOn: "ceo", text: "limit" }), unavailable: (label) => { asked.push(label); return null; }, deliver: recordingDelivery([]) };
  const claude = harness(paused);
  await claude.drain("liaison", claude.queuePath);
  assert.deepEqual(readHandoffs(claude.queuePath).map((entry) => entry.id), [claude.mine.id, claude.theirs.id]);
  assert.deepEqual(asked, []);
  const codex = harness({ ...paused, agents: () => [{ label: "reviewer-18", status: "idle" }] });
  queueHandoff(codex.queuePath, { session: "reviewer-18", prompt: "the review order", decision: true });
  await codex.drain("reviewer-18", codex.queuePath);
  assert.deepEqual(asked, ["reviewer-18"]);
  assert.deepEqual(readHandoffs(codex.queuePath).map((entry) => entry.id), [codex.mine.id, codex.theirs.id]);
});

test("a wait that times out or a herdr that fails delivers nothing and says one line", async () => {
  const run = harness({ herdr: async () => { throw new Error("timed out\nand more"); } });
  await run.drain("liaison", run.queuePath);
  assert.deepEqual(run.delivered, []);
  assert.deepEqual(run.logs, ["messaging: the order queued for liaison is not delivered yet, and is tried again every minute: timed out level=info"]);
});

test("a seat busy past one wait gets its order from a later call, and the reason it waited is said once", async () => {
  let isBusy = true;
  const run = harness({ herdr: async () => { if (isBusy) throw new Error("timed out"); } });
  await run.drain("liaison", run.queuePath);
  await run.drain("liaison", run.queuePath);
  assert.equal(run.waits.length, 2, "each call waits for the seat again");
  assert.equal(run.logs.length, 1);
  isBusy = false;
  await run.drain("liaison", run.queuePath);
  assert.deepEqual(run.delivered, [{ handoffs: [run.mine.id], queuePath: run.queuePath }]);
});

test("a call with nothing queued for the seat asks herdr nothing and says nothing", async () => {
  const run = harness();
  await run.drain("reviewer-18", run.queuePath);
  assert.deepEqual([run.waits, run.delivered, run.logs], [[], [], []]);
});

test("a roster herdr will not give delivers nothing and says one line", async () => {
  const run = harness({ agents: () => null });
  await run.drain("liaison", run.queuePath);
  assert.deepEqual(run.delivered, []);
  assert.equal(run.logs.length, 1);
});

test("a second call while a wait runs starts no second wait; one after it has ended does", async () => {
  const ends: PromiseWithResolvers<void>[] = [Promise.withResolvers(), Promise.withResolvers()];
  let herdrCalls = 0;
  const run = harness({ herdr: () => ends[herdrCalls++]!.promise });
  const first = run.drain("liaison", run.queuePath);
  await run.drain("liaison", run.queuePath);
  assert.equal(run.waits.length, 1);
  ends[0]!.resolve();
  await first;
  assert.equal(run.delivered.length, 1);
  const third = run.drain("liaison", run.queuePath);
  assert.equal(run.waits.length, 2);
  ends[1]!.resolve();
  await third;
});

test("the wait ends with the caller's `until`, so it never outlives the listener, and then nothing is delivered", async () => {
  const run = harness({ herdr: (_arguments, _timeoutMs, until) => new Promise((done, fail) => {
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

test("HEY-103: on a ticket host the wait, the roster, the allowance read, the clear and the order are all in the host's session", async () => {
  const calls: string[][] = [];
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    if (arguments_.includes("list")) return JSON.stringify({ result: { workspaces: [{ workspace_id: "w1", label: "liaison", agent_status: "idle" }], panes: [] } });
    return "{}";
  };
  const harnessed = harness({ session: "board-x", run, agents: undefined, pause: () => null, deliver: recordingDelivery(calls) });
  await harnessed.drain("liaison", harnessed.queuePath);
  assert.deepEqual(harnessed.waits.map((wait) => wait.args.slice(0, 2)), [["--session", "board-x"]]);
  const verbs = calls.map((arguments_) => `${arguments_[1]} ${arguments_[2]} ${arguments_[3]}`);
  for (const verb of ["workspace list", "agent get", "agent prompt"]) assert.ok(verbs.some((seen) => seen.endsWith(verb)), `${verb} was called: ${verbs.join("; ")}`);
  assert.deepEqual([...new Set(calls.map((arguments_) => arguments_[1]))], ["board-x"]);
});

test("HEY-103: with no session given, the host this test run lays (a project host) keeps the drain in `org`", async () => {
  const calls: string[][] = [];
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    return arguments_.includes("list") ? JSON.stringify({ result: { workspaces: [{ workspace_id: "w1", label: "liaison", agent_status: "idle" }], panes: [] } }) : "{}";
  };
  const harnessed = harness({ run, agents: undefined, pause: () => null, deliver: recordingDelivery(calls) });
  await harnessed.drain("liaison", harnessed.queuePath);
  assert.deepEqual(harnessed.waits.map((wait) => wait.args.slice(0, 2)), [["--session", "org"]]);
  assert.ok(calls.length > 0);
  assert.deepEqual([...new Set(calls.map((arguments_) => arguments_[1]))], ["org"]);
});
