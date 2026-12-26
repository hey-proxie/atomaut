// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
/**
 * Every export takes its `run` or its reader as a parameter, so the tests never start a running org.
 * The process tests near the foot of this file are the one exception: they run `wake.ts` with a stub `herdr` on `PATH`, because a seam is what a deleted call goes around.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { route, WAKEABLE, EXIT } from "../../wake/exit-and-limits.ts";
import { undelivered, parseOrders } from "../../wake/seat-reset.ts";
import { readLedger } from "../../wake/session-endings.ts";
import { readAgents } from "../../agents/herdr-agents.ts";
import { addressed } from "../../wake/fyi-queue.ts";
import { CLEAR_TIMEOUT_MS } from "../../wake/fyi-delivery-and-limits.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { deliver, agents, ROSTER, refusalText } from "./stand-ins-fixture.ts";
import type { RouteRefusal } from "../index.types.ts";

test("the exit codes match work-gate's polarity -- a refused read is never a quiet org", () => {
  assert.deepEqual({ ...EXIT }, { QUIET: 0, ATTENTION: 1, CANNOT_ASK: 2 });
});

function assertStatusRefused(status: string) {
  const got = route("reviewer", agents({ reviewer: status }), { roster: ROSTER });
  assert.ok("refusal" in got, `"${status}" must not receive a prompt, but it was routed one`);
  assert.match(refusalText(got), new RegExp(status),
    "the refusal must name the state, or it cannot be acted on");
}

test("only idle and done take an order -- working and blocked are not routed around", () => {
  assert.deepEqual([...WAKEABLE], ["idle", "done"]);
  for (const status of ["working", "blocked", "unknown"]) {
    assertStatusRefused(status);
  }
});

test("a named session routes to itself when idle", () => {
  assert.deepEqual(route("reviewer-2", agents({ reviewer: "idle", "reviewer-2": "idle" }), { roster: ROSTER }),
    { label: "reviewer-2" });
});

test("a session herdr does not know is REFUSED, never silently dropped", () => {
  const got = route("reviewer-3", agents({ reviewer: "idle" }), { roster: ROSTER });
  assert.match(refusalText(got), /no workspace labelled "reviewer-3"/);
});

test("the engineers pool takes the first FREE engineer in roster order, deterministically", () => {
  const got = route("engineers", agents({ "worker-capture": "working", "worker-judge": "idle", "worker-tooling": "idle" }), { roster: ROSTER });
  assert.deepEqual(got, { label: "worker-judge" },
    "roster order decides, so the same two inputs always name the same engineer");
});

test("a fully busy pool is refused WITH the states that made it busy", () => {
  const got = route("engineers", agents({ "worker-capture": "working", "worker-judge": "blocked", "worker-tooling": "unknown" }), { roster: ROSTER });
  const { refusal } = got as RouteRefusal;
  assert.match(refusal, /no engineer is idle/);
  for (const seen of ["worker-capture=working", "worker-judge=blocked", "worker-tooling=unknown"]) {
    assert.ok(refusal.includes(seen), `the refusal must show ${seen}, or nobody can tell why nothing woke`);
  }
});

test("an engineer absent from herdr reads as absent, not as idle", () => {
  const got = route("engineers", agents({ "worker-capture": "working" }), { roster: ROSTER });
  assert.match(refusalText(got), /worker-judge=absent/);
});

test("a causeKey already delivered is not delivered again", () => {
  const orders = [{ causeKey: "reviewer/draft/pr-1/abc" }, { causeKey: "reviewer/draft/pr-2/def" }];
  assert.deepEqual(undelivered(orders, new Set(["reviewer/draft/pr-1/abc"])),
    [{ causeKey: "reviewer/draft/pr-2/def" }]);
});

test("a causeKey repeated WITHIN one tick wakes once, not twice", () => {
  const dup = { causeKey: "engineers/ready/7" };
  assert.deepEqual(undelivered([dup, { ...dup }], new Set()), [dup]);
});

test("a missing ledger is an empty ledger; an unreadable one is NOT", () => {
  const enoent = Object.assign(new Error("nope"), { code: "ENOENT" });
  assert.deepEqual(readLedger("/nonexistent", { read: () => { throw enoent; } }), new Set());
  const eacces = Object.assign(new Error("denied"), { code: "EACCES" });
  assert.throws(() => readLedger("/unreadable", { read: () => { throw eacces; } }), /denied/,
    "a ledger that cannot be read must not read as 'nothing has been delivered' -- that re-wakes everything");
});

test("readLedger ignores blank lines rather than storing an empty causeKey", () => {
  const now = Date.now();
  const raw = `${now}\ta\n\n  \n${now}\tb\n`;
  assert.deepEqual(readLedger("x", { read: () => raw }), new Set(["a", "b"]));
  assert.deepEqual(readLedger("x", { read: () => `${now}\t\n` }), new Set(),
    "a timestamp with no key is malformed, not an empty causeKey");
});

test("an order missing session, causeKey or prompt is REFUSED, never skipped", () => {
  assert.throws(() => parseOrders(JSON.stringify({ session: "reviewer", causeKey: "k" })),
    /missing session\/causeKey\/prompt/, "a malformed order must not silently deliver nothing");
  assert.deepEqual(parseOrders(""), [], "no orders is not malformed");
});

test("readAgents: herdr not answering is null, and an empty org is [] -- they are different answers", () => {
  assert.equal(readAgents({ run: () => { throw new Error("no socket"); } }), null);
  assert.equal(readAgents({ run: () => "not json" }), null);
  assert.deepEqual(readAgents({ run: () => JSON.stringify({ result: { workspaces: [] } }) }), []);
  assert.deepEqual(readAgents({ run: () => JSON.stringify({ result: { workspaces: [{ label: "ceo" }] } }) }),
    [{ label: "ceo", status: "unknown" }], "a workspace with no agent_status reads as unknown, not as idle");
});

test("deliver sends the prompt to the routed agent and records only what herdr accepted", () => {
  const calls: string[][] = [];
  const recorded: string[] = [];
  const { sent, refused } = deliver([{ session: "reviewer", causeKey: "k1", prompt: "review pr 7" }], { agents: agents({ reviewer: "idle" }), roster: ROSTER }, { run: (arguments_: string[]) => { calls.push(arguments_); return ""; }, record: (k: string) => { recorded.push(k); } });
  assert.deepEqual(refused, []);
  assert.deepEqual(sent, ["reviewer <- k1"]);
  assert.deepEqual(recorded, ["k1"]);
  assert.equal(calls.length, 3, "clear, wait, then the order");
  assert.deepEqual(calls[0], ["--session", "org", "agent", "prompt", "reviewer", "/clear"]);
  assert.deepEqual(calls[1], ["--session", "org", "agent", "wait", "reviewer",
    "--until", "idle", "--until", "done", "--timeout", String(CLEAR_TIMEOUT_MS)]);
  assert.deepEqual(calls[2].slice(0, 5), ["--session", "org", "agent", "prompt", "reviewer"]);
  assert.equal(calls[2][5], addressed({ session: "reviewer", prompt: "review pr 7" }, "reviewer"));
  assert.match(calls[2][5], /You are `reviewer`/);
  assert.ok(calls[2][5].includes("review pr 7"), "the order's own text must survive");
});

test("a prompt herdr REFUSES is not recorded, so the next tick retries it", () => {
  const recorded: string[] = [];
  const { sent, refused } = deliver([{ session: "reviewer", causeKey: "k1", prompt: "p" }], { agents: agents({ reviewer: "idle" }), roster: ROSTER }, { run: () => { throw new Error("agent_blocked"); }, record: (k: string) => { recorded.push(k); } });
  assert.deepEqual(sent, []);
  assert.deepEqual(recorded, [], "recording a wake that never landed loses it for good");
  assert.ok(refused.some((r: string) => /k1: herdr refused the prompt to "reviewer" \(agent_blocked/.test(r)),
    `expected a prompt refusal, got ${JSON.stringify(refused)}`);
});

test("an agent woken THIS tick is working, so a second order goes to the next engineer", () => {
  const { sent, refused } = deliver([{ session: "engineers", causeKey: "k1", prompt: "row 1" },
     { session: "engineers", causeKey: "k2", prompt: "row 2" }], { agents: agents({ "worker-capture": "idle", "worker-judge": "idle", "worker-tooling": "working" }), roster: ROSTER }, { run: () => "", record: () => {} });
  assert.deepEqual(refused, []);
  assert.deepEqual(sent, ["worker-capture <- k1", "worker-judge <- k2"],
    "the second order must not be typed into the terminal of an agent woken a moment earlier");
});

test("deliver never mutates the agent list it was handed", () => {
  const live = agents({ reviewer: "idle" });
  deliver([{ session: "reviewer", causeKey: "k", prompt: "p" }], { agents: live, roster: ROSTER }, { run: () => "", record: () => {} });
  assert.deepEqual(live, [{ label: "reviewer", status: "idle" }]);
});

afterEach(() => forgetActivation());
