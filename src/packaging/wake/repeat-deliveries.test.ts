// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { JUDGMENT_TTL_MS, deliveryCounts, RUN_IDLE_RESET_MS } from "../../wake/seat-reset.ts";
import { readLedger, WAKE_TTL_MS } from "../../wake/session-endings.ts";
import { MAX_DELIVERIES, CLEAR_TIMEOUT_MS } from "../../wake/fyi-delivery-and-limits.ts";
import { clearContext, CLEAR_SETTLE_MS } from "../../wake/fyi-queue.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { noSettle, deliver, agents, ROSTER } from "./stand-ins-fixture.ts";

/**
 * Lays out one delivery of a cause per gap, each `gap` milliseconds after the one before, and returns it as ledger text.
 * @param first the clock of the first delivery, in milliseconds
 * The shipped timer fires every two minutes, so a real gap between re-offers is the TTL plus about a tick of drift.
 * @param gaps the milliseconds between each delivery and the one before it
 */
const runOfDeliveries = (first: number, gaps: number[]) => {
  let at = first;
  return [`${at}\tk`, ...gaps.map((gap) => `${at += gap}\tk`)].join("\n");
};

const GAPS_IN_A_TRIPPED_RUN = MAX_DELIVERIES - 1;

test("a gap of exactly the re-offer interval IS the re-offer, and it continues the run", () => {
  const first = Date.now() - 10 * RUN_IDLE_RESET_MS;
  const at = first + JUDGMENT_TTL_MS;
  const live = (now: number) => readLedger("x", { read: () => `${first}\tk-key/judgment-cause/1`, now, judgment: new Set(["judgment-cause"]) }).size;
  assert.equal(live(at - 1), 1, "one millisecond inside the window the answer still stands");
  assert.equal(live(at), 0, "at exactly the TTL the cause is re-offered -- this is the boundary");
  const exact = runOfDeliveries(first, Array.from({ length: GAPS_IN_A_TRIPPED_RUN }, () => JUDGMENT_TTL_MS));
  assert.equal(deliveryCounts("x", () => exact).get("k"), MAX_DELIVERIES,
    "six deliveries a re-offer apart are ONE run, so the breaker trips");
});

test("delivery drift on top of the re-offer interval does not reset the run either", () => {
  const first = Date.now() - 10 * RUN_IDLE_RESET_MS;
  const drifted = runOfDeliveries(first, Array.from({ length: GAPS_IN_A_TRIPPED_RUN }, () => JUDGMENT_TTL_MS + 60_000));
  assert.equal(deliveryCounts("x", () => drifted).get("k"), MAX_DELIVERIES,
    "a minute of drift per gap is still the same standing cause");
  const barely = runOfDeliveries(first, Array.from({ length: GAPS_IN_A_TRIPPED_RUN }, () => JUDGMENT_TTL_MS + 1));
  assert.equal(deliveryCounts("x", () => barely).get("k"), MAX_DELIVERIES,
    "and so is one millisecond -- the outcome must not hang on 7200000 against 7200001");
});

test("positive control: a gap of one re-offer window missed ENTIRELY still resets the run", () => {
  const first = Date.now() - 10 * RUN_IDLE_RESET_MS;
  const atTheLimit = runOfDeliveries(first, [JUDGMENT_TTL_MS, RUN_IDLE_RESET_MS]);
  assert.equal(deliveryCounts("x", () => atTheLimit).get("k"), 3,
    "a gap of exactly RUN_IDLE_RESET_MS is not longer than it, so the run stands");
  const past = runOfDeliveries(first, [JUDGMENT_TTL_MS, RUN_IDLE_RESET_MS + 1]);
  assert.equal(deliveryCounts("x", () => past).get("k"), 1,
    "one millisecond longer and it IS a new run -- without this the assertions above pass on a reset "
    + "that can never fire");
});

test("a cause delivered MAX times is named and STOPPED, never offered again", () => {
  const calls: string[][] = [];
  const counts = new Map([["k1", MAX_DELIVERIES]]);
  const { sent, stuck } = deliver([{ session: "reviewer", causeKey: "k1", prompt: "p" }], { agents: agents({ reviewer: "idle" }), roster: ROSTER }, { run: (a: string[]) => { calls.push(a); return ""; }, record: () => {}, counts });
  assert.deepEqual(sent, []);
  assert.deepEqual(calls, [], "an agent that has ignored this six times must not be prompted a seventh");
  assert.match(stuck[0], /k1: delivered 6 times and the cause is still true/);
});

test("a cause below the limit is still delivered", () => {
  const counts = new Map([["k1", MAX_DELIVERIES - 1]]);
  const { sent, stuck } = deliver([{ session: "reviewer", causeKey: "k1", prompt: "p" }], { agents: agents({ reviewer: "idle" }), roster: ROSTER }, { run: () => "", record: () => {}, counts });
  assert.deepEqual(stuck, []);
  assert.deepEqual(sent, ["reviewer <- k1"]);
});

test("#2685: an outage-marked capped cause is named in `outaged`, never `stuck`", () => {
  const counts = new Map([["k1", MAX_DELIVERIES]]);
  const { sent, stuck, outaged } = deliver([{ session: "reviewer", causeKey: "k1", prompt: "p", outageNow: true }], { agents: agents({ reviewer: "idle" }), roster: ROSTER }, { run: () => "", record: () => {}, counts });
  assert.deepEqual(sent, []);
  assert.deepEqual(stuck, [], "not handed to escalateStuck's input at all");
  assert.deepEqual(outaged, ["k1"]);
});

test("#2685: an outage-marked cause is STILL not retried -- MAX_DELIVERIES caps it either way", () => {
  const calls: string[][] = [];
  const counts = new Map([["k1", MAX_DELIVERIES]]);
  deliver([{ session: "reviewer", causeKey: "k1", prompt: "p", outageNow: true }], { agents: agents({ reviewer: "idle" }), roster: ROSTER }, { run: (a: string[]) => { calls.push(a); return ""; }, record: () => {}, counts });
  assert.deepEqual(calls, [], "outageNow changes WHERE a capped cause is reported, never whether it is retried");
});

test("#2685: several DIFFERENT causes marked outageNow in the same run are named TOGETHER, not one stuck row each", () => {
  const counts = new Map([["k1", MAX_DELIVERIES], ["k2", MAX_DELIVERIES]]);
  const { stuck, outaged } = deliver([{ session: "reviewer", causeKey: "k1", prompt: "p1", outageNow: true },
      { session: "ceo", causeKey: "k2", prompt: "p2", outageNow: true }], { agents: agents({ reviewer: "idle" }), roster: ROSTER }, { run: () => "", record: () => {}, counts });
  assert.deepEqual(stuck, [], "ZERO of them reach escalateStuck's input");
  assert.deepEqual(outaged, ["k1", "k2"], "both named, as ONE outage batch rather than two stuck rows");
});

test("#2685: an unmarked cause at the cap is unaffected -- outageNow is opt-in, not a new default", () => {
  const counts = new Map([["k1", MAX_DELIVERIES]]);
  const { stuck, outaged } = deliver([{ session: "reviewer", causeKey: "k1", prompt: "p" }], { agents: agents({ reviewer: "idle" }), roster: ROSTER }, { run: () => "", record: () => {}, counts });
  assert.deepEqual(outaged, []);
  assert.match(stuck[0], /k1: delivered 6 times and the cause is still true/,
    "an ordinary capped cause reads exactly as it always has");
});

test("every delivery CLEARS the session's context before prompting it", () => {
  const calls: string[][] = [];
  deliver([{ session: "reviewer", causeKey: "k", prompt: "p" }], { agents: agents({ reviewer: "idle" }), roster: ROSTER }, { run: (a: string[]) => { calls.push(a); return ""; }, record: () => {} });
  assert.equal(calls[0][5], "/clear", "the clear must come FIRST, or the order pays the old context");
});

test("a REFUSED clear still delivers -- expensive beats undelivered -- and is reported on the DELIVERED line, not as UNDELIVERED (#3546)", () => {
  const calls: string[][] = [];
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    if (arguments_[5] === "/clear") throw new Error("agent_blocked");
    return "";
  };
  const { sent, refused } = deliver([{ session: "reviewer", causeKey: "k", prompt: "p" }], { agents: agents({ reviewer: "idle" }), roster: ROSTER }, { run, record: () => {} });
  assert.equal(sent.length, 1, "a bloated context is worse than a fresh one, not worse than none");
  assert.match(sent[0], /^reviewer <- k \[reviewer: \/clear refused \(agent_blocked\)\]$/, "the refusal rides on the line that says it was delivered");
  assert.deepEqual(refused, [], "one order, one status: a delivered order is not also UNDELIVERED, and nothing says 'delivered anyway' (#3546)");
});

test("clearContext reports a refusal rather than throwing, and null on success", () => {
  assert.equal(clearContext(() => "", "reviewer", noSettle), null);
  assert.match(String(clearContext(() => { throw new Error("no socket"); }, "ceo")),
    /ceo: \/clear refused \(no socket/);
});

test("the clear WAITS for the agent to settle, or it races the order that follows", () => {
  const calls: string[][] = [];
  clearContext((a: string[]) => { calls.push(a); return ""; }, "ceo", noSettle);
  assert.equal(calls.length, 2, "one submit, one wait -- the settle is a delay, not a command");
  assert.deepEqual(calls[0].slice(5), ["/clear"], "the submit carries no wait flags");
  assert.equal(calls[1][3], "wait");
  assert.ok(calls[1].includes("--timeout"),
    "an unbounded wait would hang the whole tick on one stuck agent");
});

test("the clear timeout is bounded and not absurd", () => {
  assert.ok(CLEAR_TIMEOUT_MS >= 5_000, "a clear needs time to land; too short re-creates the race");
  assert.ok(CLEAR_TIMEOUT_MS <= 120_000, "longer than two minutes and one stuck agent stalls every tick");
});

test("the settle is EXACTLY the measured five seconds -- 0 mangles, and a long one stalls every tick", () => {
  assert.equal(CLEAR_SETTLE_MS, 5_000, "the value measured clean with margin on the live org; change it only with a new measurement");
});

test("a JUDGMENT cause outlives the action window -- its answer is durable while it is fresh", () => {
  const stale = `${Date.now() - WAKE_TTL_MS * 3}\torchestrator/lane-backlog-unpromoted/lane:orchestrator/1`;
  const judgment = new Set(["lane-backlog-unpromoted"]);
  assert.deepEqual([...readLedger("x", { read: () => stale, now: Date.now(), judgment })],
    ["orchestrator/lane-backlog-unpromoted/lane:orchestrator/1"],
    "re-asking buys a model turn to reach a conclusion somebody already reached");
});

test("a judgment cause DOES eventually expire -- durable is not eternal", () => {
  const ancient = `${Date.now() - JUDGMENT_TTL_MS - 1}\tproduct-manager/ready-queue-empty/22`;
  assert.deepEqual([...readLedger("x", { read: () => ancient, now: Date.now(), judgment: new Set(["ready-queue-empty"]) })], [],
    "an empty shelf nobody may be asked about again is an org that stops, and it did");
});

test("the judgment window is LONGER than the action one, or the exemption means nothing", () => {
  assert.ok(JUDGMENT_TTL_MS > WAKE_TTL_MS * 3,
    "#1699 measured six futile turns over two hours at the action expiry; a judgment window that does "
    + "not clear that span buys nothing and this file would be pinning a distinction with no difference");
});

test("an ACTION cause still expires -- a wake that did not stick must be re-offered", () => {
  const stale = `${Date.now() - WAKE_TTL_MS * 3}\tengineers/ready-row-unclaimed/1433`;
  assert.deepEqual([...readLedger("x", { read: () => stale, now: Date.now(), judgment: new Set(["lane-backlog-unpromoted"]) })], [],
    "#1433 sat Ready overnight because a spent key silenced it for ever -- that must still expire");
});

test("the state is in the KEY, so a real change still reaches the owner at once", () => {
  const judgment = new Set(["lane-backlog-unpromoted"]);
  const stale = `${Date.now() - WAKE_TTL_MS * 3}\torchestrator/lane-backlog-unpromoted/lane:orchestrator/1`;
  const live = readLedger("x", { read: () => stale, now: Date.now(), judgment });
  assert.ok(!live.has("orchestrator/lane-backlog-unpromoted/lane:orchestrator/2"),
    "a lane that grew is a new question and must not inherit the old answer's silence");
});

afterEach(() => forgetActivation());
