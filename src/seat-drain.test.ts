// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every herdr call here is injected or a fake `herdr` on PATH; no case asks which GitHub account the host declares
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
import { createSeatDrain, type DrainDeps } from "./seat-drain.ts";
import { queueHandoff, readHandoffs } from "./wake/seat-reset.ts";
import { deliverHandoffs } from "./wake/session-endings.ts";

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

test("a pause holds a Claude seat unasked, and leaves a Codex reviewer to answer for itself, as on a tick", async () => {
  const asked: string[] = [];
  const paused: DrainDeps = { pause: () => ({ limitedUntil: Date.now() + 3_600_000, seenOn: "ceo", text: "limit" }), unavailable: (label) => { asked.push(label); return null; }, deliver: recordingDelivery([]) };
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

test("HEY-103: on a ticket host the wait, the roster, the allowance read, the clear and the order are all in the host's session", async () => {
  const calls: string[][] = [];
  const run = (args: string[]) => {
    calls.push(args);
    if (args.includes("list")) return JSON.stringify({ result: { workspaces: [{ workspace_id: "w1", label: "liaison", agent_status: "idle" }], panes: [] } });
    return "{}";
  };
  const harnessed = harness({ session: "board-x", run, agents: undefined, pause: () => null, deliver: recordingDelivery(calls) });
  await harnessed.drain("liaison", harnessed.queuePath);
  assert.deepEqual(harnessed.waits.map((wait) => wait.args.slice(0, 2)), [["--session", "board-x"]]);
  const verbs = calls.map((args) => `${args[1]} ${args[2]} ${args[3]}`);
  for (const verb of ["workspace list", "agent get", "agent prompt"]) assert.ok(verbs.some((seen) => seen.endsWith(verb)), `${verb} was called: ${verbs.join("; ")}`);
  assert.deepEqual([...new Set(calls.map((args) => args[1]))], ["board-x"]);
});

test("HEY-103: with no session given, the host this test run lays (a project host) keeps the drain in `org`", async () => {
  const calls: string[][] = [];
  const run = (args: string[]) => {
    calls.push(args);
    return args.includes("list") ? JSON.stringify({ result: { workspaces: [{ workspace_id: "w1", label: "liaison", agent_status: "idle" }], panes: [] } }) : "{}";
  };
  const harnessed = harness({ run, agents: undefined, pause: () => null, deliver: recordingDelivery(calls) });
  await harnessed.drain("liaison", harnessed.queuePath);
  assert.deepEqual(harnessed.waits.map((wait) => wait.args.slice(0, 2)), [["--session", "org"]]);
  assert.ok(calls.length > 0);
  assert.deepEqual([...new Set(calls.map((args) => args[1]))], ["org"]);
});
