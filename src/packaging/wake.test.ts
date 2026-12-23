// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
/**
 * Every export takes its `run` or its reader as a parameter, so the tests never start a running org.
 * The process tests near the foot of this file are the one exception: they run `wake.ts` with a stub `herdr` on `PATH`, because a seam is what a deleted call goes around.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, chmodSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { route, WAKEABLE, EXIT, blockedSessions } from "../wake/exit-and-limits.ts";
import { undelivered, parseOrders, JUDGMENT_TTL_MS, deliveryCounts, RESET } from "../wake/seat-reset.ts";
import { readLedger, WAKE_TTL_MS, endedRuns } from "../wake/session-endings.ts";
import { deliver as settlingDeliver } from "../wake/fyi-queue.ts";
import { readAgents } from "../herdr-agents.ts";
import { MAX_DELIVERIES } from "../wake/fyi-delivery-and-limits.ts";
import { HOME_CHECKOUT } from "../project-config.ts";
import { REPO } from "../project-identity.ts";
import { trackedTopLevelDirs } from "../region-paths.ts";
import { copyToolAndProject, importClosure } from "./copied-tool-fixture.ts";
import { isLiveSession } from "../arm-pr.ts";
import { afterGate, GATE, EXIT as TICK_EXIT } from "../work-tick.ts";
import { spawnInvocation } from "../wake/pull-request-spawn-orders.ts";
import { addressed, clearContext, CLEAR_SETTLE_MS } from "../wake/fyi-queue.ts";
import { CLEAR_TIMEOUT_MS, SETTLE_TEST_CLOCK_ENV, settleWaitMs } from "../wake/fyi-delivery-and-limits.ts";
import { RUN_IDLE_RESET_MS } from "../wake/seat-reset.ts";
import { stuckRowOf, escalateStuck } from "../wake/merge-queue-wait.ts";
import { spawnableRole, isPilotOrder, MAX_SPAWNS_PER_TICK, engineerRoles, rosterFrom } from "../wake/pull-request-spawn-orders.ts";
import { SPAWN_CAUSES } from "../wake/exit-and-limits.ts";
import { handoffId, handoffQueuePath, ledgerPathFrom, readHandoffs, queueHandoff, dropHandoffs, staleHandoffs, nothingToDeliver, HANDOFF_STALE_MS, HANDOFF_QUEUE_FILE } from "../wake/seat-reset.ts";
import { deliverHandoffs as settlingDeliverHandoffs, handoffOrder } from "../wake/session-endings.ts";
import { engineerEligibility, b2Verdict } from "../wake/exit-and-limits.ts";
import { ledgerKeyOf } from "../wake/seat-reset.ts";
import { ledgerLine } from "../wake/session-endings.ts";
import { AUTOCOMPACT_WINDOW_TOKENS, PER_ROW_DISALLOWED_TOOLS, WORKER_SETTINGS_PATH }
  from "../worker-profile.ts";
import { sparePathsFrom } from "../wake/session-endings.ts";
import { homeHostConfig, hostConfigPath } from "../host-config.ts";
import { handoffBacklog, backlogReport, fitBatch, waitedFor, staleReport, BATCH_WRAPPER_BYTES } from "../wake/fyi-queue.ts";
import { handoffBatches, PROMPT_ARG_MAX, HANDOFF_BATCH_BYTES, targetLabelBytes } from "../wake/session-endings.ts";
import { startedPanes } from "./started-pane.ts";
import { dropUnknownHandoffs, UNKNOWN_SESSION_MS } from "../wake/session-endings.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRowsWorld } from "../plugins/fakes/code-host-rows.ts";
import { hostFileWithoutStateDir } from "../lib/undeclared-host-fixture.ts";
/**
 * #2546: a test that is not ABOUT the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay.
 * The settle exists because `agent prompt` returns before the agent consumes the text, and `/clear` moves nothing observable, so it is a fixed delay rather than a wait.
 */
const noSettle = () => {};
const deliver: typeof settlingDeliver = (orders, agents, roster, deps) => settlingDeliver(orders, agents, roster, { ...deps, sleep: noSettle });
const deliverHandoffs: typeof settlingDeliverHandoffs = (handoffs, agents, roster, deps) =>
  settlingDeliverHandoffs(handoffs, agents, roster, { ...deps, sleep: noSettle });


/**
 * Builds the agent list `route` reads. `route` picks an engineer by liveness alone: whether a row is yours is `row-claim.ts`'s question, so the pool only picks someone free to go and ask it.
 * @param spec a map of session label to the status herdr reports for it
 */
const agents = (spec: Record<string, string>) =>
  Object.entries(spec).map(([label, status]) => ({ label, status }));
const ROSTER = ["worker-capture", "worker-judge", "worker-tooling"];

/**
 * Narrowing that ASSERTS rather than casts -- a wrong shape fails here with the value, not at a cast.
 * @param got the value `route` or a spawn returned, expected to be a refusal
 */
function refusalText(got: unknown): string {
  assert.ok(got && typeof got === "object" && "refusal" in got, `expected a refusal, got ${JSON.stringify(got)}`);
  return (got as { refusal: string }).refusal;
}
function spawned(got: unknown): { args: string[]; profile: { kind: string; model: string; effort: string } } {
  assert.ok(got && typeof got === "object" && "args" in got, `expected a spawn, got ${JSON.stringify(got)}`);
  return got as { args: string[]; profile: { kind: string; model: string; effort: string } };
}

test("the exit codes match work-gate's polarity -- a refused read is never a quiet org", () => {
  assert.deepEqual({ ...EXIT }, { QUIET: 0, ATTENTION: 1, CANNOT_ASK: 2 });
});

test("only idle and done take an order -- working and blocked are not routed around", () => {
  assert.deepEqual([...WAKEABLE], ["idle", "done"]);
  for (const status of ["working", "blocked", "unknown"]) {
    const got = route("reviewer", agents({ reviewer: status }), ROSTER);
    assert.ok("refusal" in got, `"${status}" must not receive a prompt, but it was routed one`);
    assert.match(refusalText(got), new RegExp(status),
      "the refusal must name the state, or it cannot be acted on");
  }
});

test("a named session routes to itself when idle", () => {
  assert.deepEqual(route("reviewer-2", agents({ reviewer: "idle", "reviewer-2": "idle" }), ROSTER),
    { label: "reviewer-2" });
});

test("a session herdr does not know is REFUSED, never silently dropped", () => {
  const got = route("reviewer-3", agents({ reviewer: "idle" }), ROSTER);
  assert.match(refusalText(got), /no workspace labelled "reviewer-3"/);
});

test("the engineers pool takes the first FREE engineer in roster order, deterministically", () => {
  const got = route("engineers",
    agents({ "worker-capture": "working", "worker-judge": "idle", "worker-tooling": "idle" }), ROSTER);
  assert.deepEqual(got, { label: "worker-judge" },
    "roster order decides, so the same two inputs always name the same engineer");
});

test("a fully busy pool is refused WITH the states that made it busy", () => {
  const got = route("engineers",
    agents({ "worker-capture": "working", "worker-judge": "blocked", "worker-tooling": "unknown" }), ROSTER);
  const { refusal } = got as { refusal: string };
  assert.match(refusal, /no engineer is idle/);
  for (const seen of ["worker-capture=working", "worker-judge=blocked", "worker-tooling=unknown"]) {
    assert.ok(refusal.includes(seen), `the refusal must show ${seen}, or nobody can tell why nothing woke`);
  }
});

test("an engineer absent from herdr reads as absent, not as idle", () => {
  const got = route("engineers", agents({ "worker-capture": "working" }), ROSTER);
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
  assert.deepEqual(readLedger("/nonexistent", () => { throw enoent; }), new Set());
  const eacces = Object.assign(new Error("denied"), { code: "EACCES" });
  assert.throws(() => readLedger("/unreadable", () => { throw eacces; }), /denied/,
    "a ledger that cannot be read must not read as 'nothing has been delivered' -- that re-wakes everything");
});

test("readLedger ignores blank lines rather than storing an empty causeKey", () => {
  const now = Date.now();
  const raw = `${now}\ta\n\n  \n${now}\tb\n`;
  assert.deepEqual(readLedger("x", () => raw), new Set(["a", "b"]));
  assert.deepEqual(readLedger("x", () => `${now}\t\n`), new Set(),
    "a timestamp with no key is malformed, not an empty causeKey");
});

test("an order missing session, causeKey or prompt is REFUSED, never skipped", () => {
  assert.throws(() => parseOrders(JSON.stringify({ session: "reviewer", causeKey: "k" })),
    /missing session\/causeKey\/prompt/, "a malformed order must not silently deliver nothing");
  assert.deepEqual(parseOrders(""), [], "no orders is not malformed");
});

test("readAgents: herdr not answering is null, and an empty org is [] -- they are different answers", () => {
  assert.equal(readAgents(() => { throw new Error("no socket"); }), null);
  assert.equal(readAgents(() => "not json"), null);
  assert.deepEqual(readAgents(() => JSON.stringify({ result: { workspaces: [] } })), []);
  assert.deepEqual(readAgents(() => JSON.stringify({ result: { workspaces: [{ label: "ceo" }] } })),
    [{ label: "ceo", status: "unknown" }], "a workspace with no agent_status reads as unknown, not as idle");
});

test("deliver sends the prompt to the routed agent and records only what herdr accepted", () => {
  const calls: string[][] = [];
  const recorded: string[] = [];
  const { sent, refused } = deliver(
    [{ session: "reviewer", causeKey: "k1", prompt: "review pr 7" }],
    agents({ reviewer: "idle" }), ROSTER,
    { run: (args: string[]) => { calls.push(args); return ""; }, record: (k: string) => recorded.push(k) });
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
  const { sent, refused } = deliver(
    [{ session: "reviewer", causeKey: "k1", prompt: "p" }],
    agents({ reviewer: "idle" }), ROSTER,
    { run: () => { throw new Error("agent_blocked"); }, record: (k: string) => recorded.push(k) });
  assert.deepEqual(sent, []);
  assert.deepEqual(recorded, [], "recording a wake that never landed loses it for good");
  assert.ok(refused.some((r: string) => /k1: herdr refused the prompt to "reviewer" \(agent_blocked/.test(r)),
    `expected a prompt refusal, got ${JSON.stringify(refused)}`);
});

test("an agent woken THIS tick is working, so a second order goes to the next engineer", () => {
  const { sent, refused } = deliver(
    [{ session: "engineers", causeKey: "k1", prompt: "row 1" },
     { session: "engineers", causeKey: "k2", prompt: "row 2" }],
    agents({ "worker-capture": "idle", "worker-judge": "idle", "worker-tooling": "working" }), ROSTER,
    { run: () => "", record: () => {} });
  assert.deepEqual(refused, []);
  assert.deepEqual(sent, ["worker-capture <- k1", "worker-judge <- k2"],
    "the second order must not be typed into the terminal of an agent woken a moment earlier");
});

test("deliver never mutates the agent list it was handed", () => {
  const live = agents({ reviewer: "idle" });
  deliver([{ session: "reviewer", causeKey: "k", prompt: "p" }], live, ROSTER,
    { run: () => "", record: () => {} });
  assert.deepEqual(live, [{ label: "reviewer", status: "idle" }]);
});

test("work-tick: a gate that COULD NOT ASK stops the tick -- its silence is never fed forward as quiet", () => {
  const got = afterGate(GATE.CANNOT_ASK);
  assert.equal(got.deliver, false, "delivering an empty stdout from a refused read reports a quiet org");
  assert.equal(got.exit, TICK_EXIT.CANNOT_ASK);
  assert.match(String(got.why), /nothing was examined/i);
});

test("work-tick: QUIET delivers nothing and exits quiet", () => {
  assert.deepEqual(afterGate(GATE.QUIET), { deliver: false, exit: TICK_EXIT.QUIET });
});

test("work-tick: WORK delivers", () => {
  assert.equal(afterGate(GATE.WORK).deliver, true);
});

test("work-tick: PARTIAL still delivers the real orders, and says which lane went unread", () => {
  const got = afterGate(GATE.PARTIAL);
  assert.equal(got.deliver, true);
  assert.match(String(got.why), /one lane could not be read/);
});

test("work-tick: a PACED gate still delivers, says no lane could not be read; a PARTIAL one still says it", () => {
  const paced = afterGate(GATE.PACED);
  assert.equal(paced.deliver, true, "the orders the gate printed are real");
  assert.match(String(paced.why), /skipped by pacing, none refused/);
  assert.doesNotMatch(String(paced.why), /could not be read/);
  assert.notEqual(GATE.PACED, GATE.PARTIAL, "two codes, or the split is lost before the tick sees it");
  assert.match(String(afterGate(GATE.PARTIAL).why), /one lane could not be read/);
  assert.doesNotMatch(String(afterGate(GATE.PARTIAL).why), /skipped by pacing/);
});

test("work-tick: an exit code nobody documented is treated as CANNOT_ASK, never as quiet", () => {
  for (const code of [7, 129, -1]) {
    assert.equal(afterGate(code).deliver, false, `exit ${code} must not deliver`);
    assert.equal(afterGate(code).exit, TICK_EXIT.CANNOT_ASK);
  }
});

test("spawnInvocation builds a herdr start command carrying the cause's model and effort", () => {
  const got = spawnInvocation({ cause: "draft-awaiting-verdict" }, "reviewer-1630", "w7:t1");
  assert.deepEqual(spawned(got).args, [
    "--session", "org", "agent", "start", "reviewer-1630", "--kind", "codex", "--pane", "w7:t1",
    "--", "-m", "gpt-5.6-luna", "-c", 'model_reasoning_effort="medium"',
    "-c", 'approval_policy="never"', "-c", 'sandbox_mode="workspace-write"']);
});

test("spawnInvocation REFUSES a cause with no profile -- it never picks a tier on its own", () => {
  const got = spawnInvocation({ cause: "something-new" }, "w", "p");
  assert.match(refusalText(got), /cannot choose a worker for this order/);
  assert.match(refusalText(got), /no profile for cause "something-new"/);
});

test("spawnInvocation passes an operator override through to the spawned worker", () => {
  const got = spawnInvocation({ cause: "ready-row-unclaimed" }, "eng-1", "w3:t1", { effort: "max" });
  assert.ok(spawned(got).args.join(" ").includes("--effort max"));
  assert.ok(spawned(got).args.includes("claude"), "an engineer is a claude worker");
  assert.equal(spawned(got).profile.effort, "max");
});

test("the `--` separator is present, or herdr eats the agent's flags as its own", () => {
  const args: string[] = spawned(spawnInvocation({ cause: "ready-row-unclaimed" }, "e", "p")).args;
  const sep = args.indexOf("--");
  assert.ok(sep > 0, "no `--` separator");
  assert.ok(args.slice(sep).includes("--model"), "the model flag must fall AFTER the separator");
  assert.ok(!args.slice(0, sep).includes("--model"), "nothing agent-bound may precede the separator");
  assert.equal(args[args.indexOf("--kind") + 1], "claude", "herdr must be told which product to start");
});

/**
 * A `herdr` that records every call and answers `workspace create` with a pane id.
 * @param refuse decides which command lines fail; a failure carries a second line, so a test can tell an excerpt from the whole message
 */
function recordingHerdr(refuse: (said: string) => boolean = () => false) {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (args: string[]) => {
    calls.push(args);
    const answered = pane(args);
    if (answered !== null) return answered;
    const said = args.join(" ");
    if (refuse(said)) throw new Error(`herdr: refused\nstack frame nobody needs`);
    if (said.includes("workspace create")) {
      return JSON.stringify({
        result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } },
      });
    }
    return "{}";
  };
  return { calls, run, said: (verb: string) => calls.map((c) => c.join(" ")).filter((s) => s.includes(verb)) };
}

const ROW_ORDER = {
  session: "engineers",
  cause: "ready-row-unclaimed",
  causeKey: "engineers/ready-row-unclaimed/2131",
  prompt: "Ready row #2131 is unclaimed. Claim it with `--session=<you>`.",
};
/** Nobody is running: every engineer role is absent from herdr's workspace list. */
const NOBODY = agents({ ceo: "working", "product-manager": "working" });

test("#1952 ACCEPTANCE: deliver STARTS a process when no engineer exists, and the order reaches it", () => {
  const herdr = recordingHerdr();
  const recorded: string[] = [];
  const got = deliver([ROW_ORDER], NOBODY, ROSTER, { run: herdr.run, record: (k) => recorded.push(k) });

  assert.deepEqual(herdr.said("workspace create"),
    [`--session org workspace create --label worker-capture --no-focus --env DBUS_SESSION_BUS_ADDRESS=disabled: --env GH_CONFIG_DIR=/home/agent/workers/gh --env ATOMAUT_HOST=${hostConfigPath()}`],
    "the pane comes from a workspace created for the role, and `--no-focus` keeps the tick off the display");
  assert.deepEqual(herdr.said("agent start"),
    ["--session org agent start worker-capture --kind claude --pane wB:p1 -- --model sonnet --effort high "
      + `--dangerously-skip-permissions --disallowedTools ${PER_ROW_DISALLOWED_TOOLS.join(",")} --autocompact `
      + `${AUTOCOMPACT_WINDOW_TOKENS} --settings ${WORKER_SETTINGS_PATH}`],
    "the pane id is the one `workspace create` just answered with, and the model/effort are the CAUSE's -- "
    + "the standing six carry neither, which is the argument only spawning answers (#1950, correction 3)");
  assert.equal(herdr.said("agent prompt").length, 1, "the started process is given the order");
  assert.ok(herdr.said("agent prompt")[0].includes("You are `worker-capture`"),
    "addressed() is the same line a standing session gets -- a spawned one must not be told less");
  assert.deepEqual(got.sent, ["worker-capture <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
  assert.deepEqual(got.refused, []);
  assert.deepEqual(recorded, ["engineers/ready-row-unclaimed/2131"],
    "a delivered order is a spent causeKey however it was delivered, or the next tick starts another one");
});

test("#1952: the name is a LIVE ADDRESS, because `session:<name>` is an address arm-pr refuses off-list", () => {
  const herdr = recordingHerdr();
  deliver([ROW_ORDER], NOBODY, [], { run: herdr.run });
  const name = herdr.said("agent start")[0].split(" ")[4];
  assert.equal(name, "worker-2131", "named for the row, never a pick");
  assert.ok(isLiveSession(name), `the started name must be a live address; ${name} is not`);
  assert.ok(!isLiveSession("eng-2131"), "the positive control: an address off the roster and off the family is refused");
  assert.ok(!isLiveSession("worker-capture"), "and a retired standing name is refused too (#2505)");
});

test("#1952: a session that is FREE is still prompted, never replaced by a fresh process", () => {
  const herdr = recordingHerdr();
  const free = agents({ "worker-capture": "working", "worker-judge": "idle", "worker-tooling": "working" });
  const got = deliver([ROW_ORDER], free, ROSTER, { run: herdr.run });
  assert.deepEqual(herdr.said("workspace create"), [], "beside the standing path means route is asked FIRST");
  assert.deepEqual(got.sent, ["worker-judge <- engineers/ready-row-unclaimed/2131"],
    "and the standing delivery is unchanged -- no STARTED clause, because nothing was started");
  assert.equal(herdr.said("/clear").length, 1, "a standing session is still cleared before its order");
});

test("#1952: a STARTED process is not cleared -- there is nothing in it to clear", () => {
  const herdr = recordingHerdr();
  deliver([ROW_ORDER], NOBODY, ROSTER, { run: herdr.run });
  assert.deepEqual(herdr.said("/clear"), [],
    "a process two seconds old has only its own prefix, and `/clear` costs a prompt, a wait and "
    + `${CLEAR_SETTLE_MS}ms of settle to reach a floor the spawn started at`);
});

test("#1952: only the pilot's cause may start a process, and any other refusal is left WORDED AS IT WAS", () => {
  const busy = agents({ "worker-capture": "working", "worker-judge": "working", "worker-tooling": "working" });
  for (const cause of ["pr-checks-failing", "blocker-cleared", undefined]) {
    const herdr = recordingHerdr();
    const got = deliver([{ ...ROW_ORDER, cause }], busy, ROSTER, { run: herdr.run });
    assert.deepEqual(herdr.said("workspace create"), [], `"${cause}" is not a pilot cause`);
    assert.deepEqual(got.refused, [`${ROW_ORDER.causeKey}: no engineer is idle (worker-capture=working, `
      + "worker-judge=working, worker-tooling=working)"],
      "an order that was never a candidate must not have a sentence about spawning added to its refusal");
  }
  assert.deepEqual([...SPAWN_CAUSES], ["ready-row-unclaimed"], "one cause: the pilot, not the mechanism");
});

test("#1952: an order addressed to a NAMED session never starts one, whatever its cause", () => {
  const herdr = recordingHerdr();
  const named = { ...ROW_ORDER, session: "orchestrator" };
  const got = deliver([named], agents({ orchestrator: "working" }), ROSTER, { run: herdr.run });
  assert.deepEqual(herdr.said("workspace create"), []);
  assert.deepEqual(got.refused, [`${ROW_ORDER.causeKey}: "orchestrator" is working`],
    "a lane-owned ready row is one session's work; the pilot is the engineer POOL");
  assert.equal(isPilotOrder(named), false);
  assert.equal(isPilotOrder(ROW_ORDER), true);
});

test("#1952: a busy, blocked or agentless role's ADDRESS is never lent to a second process", () => {
  for (const status of ["working", "blocked", "unknown"]) {
    const held = agents({ "worker-capture": status, "worker-judge": status, "worker-tooling": status });
    assert.deepEqual(spawnableRole(ROW_ORDER, held, ROSTER), { role: "worker-2131" });
    const herdr = recordingHerdr();
    assert.deepEqual(deliver([ROW_ORDER], held, ROSTER, { run: herdr.run }).sent,
      ["worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
    assert.deepEqual(herdr.said("workspace create").filter((line) => /--label worker-(capture|judge|tooling) /.test(line)), [],
      `a ${status} role's label is not reused`);
  }
  assert.deepEqual(spawnableRole(ROW_ORDER, NOBODY, ROSTER), { role: "worker-capture" });
});

const STANDING = ["worker-capture", "worker-judge", "worker-tooling"];
/**
 * The spare addresses a fixture holds a process under. The real family is open-ended (`worker-<n>`, n from 4), so this names only the ones the fixtures use.
 */
const SPARES = ["worker-4", "worker-5", "worker-6", "worker-7", "worker-8"];
const REAL_ROSTER = engineerRoles();

/** #1604: this subtest reads the live roster in the project's `.agent-org/roles/sessions.json` (docs/project-tree-dependency.md, row 1604). It skips where the project's roster is not a11ign's, and runs wherever the tracked `packages/` tree is present. */
const SKIP_FIXTURE = trackedTopLevelDirs().includes("packages") ? false
  : "this reads the project's live engineer roster, which the fixture project does not hold as a11ign's own: it asserts a11ign's roster, which only the a11ign checkout carries";

test("#2279 / #2505: the roster is sessions.json's engineer addresses -- NONE since the standing three retired -- and the spares are one FAMILY", { skip: SKIP_FIXTURE }, () => {
  assert.deepEqual(REAL_ROSTER, [],
    "#2505: the three standing engineers are retired, so no address is listed and every engineer is a spare");
  const live = (JSON.parse(readFileSync(
    join(HOME_CHECKOUT, ".agent-org/roles/sessions.json"), "utf8",
  )) as { live: { name: string; role: string; brief: string | null; spare?: boolean;
    family?: { prefix: string; from: number } }[] }).live;
  const families = live.filter((s) => s.family !== undefined);
  assert.equal(families.length, 1, "#2403: ONE entry says `worker-<n>` for n from 4 is a spare engineer role");
  assert.deepEqual([families[0].role, families[0].spare, families[0].brief, families[0].family],
    ["engineer", true, ".agent-org/roles/engineer.md", { prefix: "worker-", from: 4 }],
    "a spare is an address, but every engineer address is briefed by the shared engineer brief");
  assert.equal(REAL_ROSTER.length, live.filter((s) => s.role === "engineer" && s.family === undefined).length,
    "no engineer address in the file is missing from what `wake` offers work to");
});

test("#2279: `wake` offers work to the file's roster by default, and `--roster` still overrides it", () => {
  assert.deepEqual(rosterFrom(["node", "wake.ts"]), REAL_ROSTER,
    "the default was a typed list of the standing three, so a role added to the file was never offered work");
  assert.deepEqual(rosterFrom(["node", "wake.ts", "--roster=worker-judge, worker-4"]), ["worker-judge", "worker-4"]);
});

test("#2279: the roster FOLLOWS THE FILE it is given -- names, order and role filter all come from it", () => {
  const dir = mkdtempSync(join(tmpdir(), "wake-roster-"));
  try {
    const path = join(dir, "sessions.json");
    writeFileSync(path, JSON.stringify({ live: [
      { name: "zed-spare", role: "engineer" },
      { name: "an-orchestrator", role: "orchestrator" },
      { name: "alpha-engineer", role: "engineer" },
      { name: "a-reviewer", role: "reviewer" },
      { name: "worker-judge", role: "engineer" },
    ] }));
    const expected = ["zed-spare", "alpha-engineer", "worker-judge"];

    assert.deepEqual(engineerRoles(path), expected, "file order, engineers only");
    assert.deepEqual(rosterFrom(["node", "wake.ts"], path), expected, "the default follows the file it is handed");
    assert.deepEqual(rosterFrom(["node", "wake.ts", "--roster=worker-4"], path), ["worker-4"],
      "`--roster` still wins over the file");
    assert.notDeepEqual(expected, REAL_ROSTER, "the fixture differs from the real roster, or it proves nothing");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2279 ACCEPTANCE: with all three standing engineers WORKING, `deliver` STARTS a process under worker-<row>", () => {
  const herdr = recordingHerdr();
  const standingBusy = agents(Object.fromEntries(STANDING.map((r) => [r, "working"])));
  const got = deliver([ROW_ORDER], standingBusy, REAL_ROSTER, { run: herdr.run });

  assert.deepEqual(herdr.said("workspace create"),
    [`--session org workspace create --label worker-2131 --no-focus --env DBUS_SESSION_BUS_ADDRESS=disabled: --env GH_CONFIG_DIR=/home/agent/workers/gh --env ATOMAUT_HOST=${hostConfigPath()}`]);
  assert.equal(herdr.said("agent start").length, 1);
  assert.ok(herdr.said("agent start")[0].startsWith("--session org agent start worker-2131 --kind claude "));
  assert.deepEqual(got.sent, ["worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
  assert.deepEqual(got.refused, []);
});

test("#2279 / #2469: a counter-named spare holding a process does not move the NEXT one's name -- it is the row's", () => {
  const herdr = recordingHerdr();
  const held = agents({ ...Object.fromEntries(STANDING.map((r) => [r, "working"])), "worker-4": "working" });
  const got = deliver([ROW_ORDER], held, REAL_ROSTER, { run: herdr.run });
  assert.deepEqual(got.sent, ["worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
});

test("#2403: every address held, INCLUDING worker-4 to worker-8, starts worker-<row> -- there is no ceiling to refuse at", () => {
  const herdr = recordingHerdr();
  const everyone = agents(Object.fromEntries([...REAL_ROSTER, ...SPARES].map((r) => [r, "working"])));
  const got = deliver([ROW_ORDER], everyone, REAL_ROSTER, { run: herdr.run });

  assert.deepEqual(got.sent, ["worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
  assert.deepEqual(got.refused, []);
  assert.equal(herdr.said("workspace create").length, 1);
  assert.ok(herdr.said("workspace create")[0].includes("--label worker-2131 "));
});

test("#1952: at most one process per tick, and the second order says so rather than going quiet", () => {
  const herdr = recordingHerdr();
  const second = { ...ROW_ORDER, causeKey: "engineers/ready-row-unclaimed/2132" };
  const got = deliver([ROW_ORDER, second], NOBODY, ROSTER, { run: herdr.run });
  assert.equal(MAX_SPAWNS_PER_TICK, 1);
  assert.equal(herdr.said("agent start").length, 1, "a partial roster read must not start the whole roster");
  assert.deepEqual(got.sent, ["worker-capture <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
  assert.deepEqual(got.refused, [`${second.causeKey}: no engineer is idle (worker-capture=working, `
    + "worker-judge=absent, worker-tooling=absent), and this tick has already started 1 "
    + "(MAX_SPAWNS_PER_TICK is 1)"]);
  assert.ok(got.refused[0].includes("worker-capture=working"),
    "the process just started is WORKING, not a free engineer the same tick may hand a second row to -- "
    + "it is not in the agent list this tick read, so `deliver` has to add it");
});

test("#1952 TEARDOWN: a refused `agent start` closes the workspace it opened, and says which", () => {
  const herdr = recordingHerdr((said) => said.includes("agent start"));
  const got = deliver([ROW_ORDER], NOBODY, ROSTER, { run: herdr.run });
  assert.deepEqual(herdr.said("workspace close"), ["--session org workspace close wB"],
    "an abandoned pane carries the ROLE's label and reports `agent_status: unknown`, which WAKEABLE "
    + "excludes and spawnableRole refuses -- so leaving it removes that engineer from the org for good");
  assert.deepEqual(got.sent, []);
  assert.match(got.refused[0], /herdr refused to start "worker-capture" \(herdr: refused\)/);
  assert.ok(!got.refused[0].includes("stack frame nobody needs"), "the excerpt is the first line only");
  assert.match(got.refused[0], /the workspace it opened \(wB\) was closed/);
});

test("#1952 TEARDOWN: a workspace naming no pane is closed too, and an unparseable answer is refused", () => {
  const paneless = (args: string[]) => args.join(" ").includes("workspace create")
    ? JSON.stringify({ result: { workspace: { workspace_id: "wB" } } }) : "{}";
  const calls: string[][] = [];
  const got = deliver([ROW_ORDER], NOBODY, ROSTER,
    { run: (args) => { calls.push(args); return paneless(args); } });
  assert.match(got.refused[0], /named no pane/);
  assert.ok(calls.some((c) => c.join(" ") === "--session org workspace close wB"),
    "an unreadable answer is the one case where the thing to clean up is the thing we cannot describe");
  assert.deepEqual(got.sent, []);
});

test("#1952 TEARDOWN: a close that FAILS is reported, never swallowed -- it needs a hand", () => {
  const herdr = recordingHerdr((said) => said.includes("agent start") || said.includes("workspace close"));
  const got = deliver([ROW_ORDER], NOBODY, ROSTER, { run: herdr.run });
  assert.equal(herdr.said("workspace close").length, 1, "the close was attempted");
  assert.match(got.refused[0], /could NOT be closed/);
  assert.match(got.refused[0], /close it by hand, or that role reads `unknown`/);
  assert.deepEqual(got.sent, []);
});

test("#1952: a started process whose PROMPT is refused is left running, and the cause stays unspent", () => {
  const herdr = recordingHerdr((said) => said.includes("agent prompt"));
  const recorded: string[] = [];
  const got = deliver([ROW_ORDER], NOBODY, ROSTER, { run: herdr.run, record: (k) => recorded.push(k) });
  assert.deepEqual(herdr.said("workspace close"), [],
    "it is a healthy idle session under a roster label -- closing it throws away a working engineer");
  assert.deepEqual(recorded, [], "an unrecorded causeKey is re-offered, and the ordinary route will place it");
  assert.match(got.refused[0], /herdr refused the prompt to "worker-capture"/);
});

test("#1952: the capped cause still reaches MAX_DELIVERIES rather than starting a process forever", () => {
  const herdr = recordingHerdr();
  const counts = new Map([[ROW_ORDER.causeKey, MAX_DELIVERIES]]);
  const got = deliver([ROW_ORDER], NOBODY, ROSTER, { run: herdr.run, counts });
  assert.deepEqual(herdr.said("workspace create"), [],
    "the stuck cap is read BEFORE the target, so a cause nobody acts on cannot spend a process a tick");
  assert.equal(got.stuck.length, 1);
});

test("the woken session is told its own name, because the order's command asks for it", () => {
  const got = addressed({ session: "engineers", prompt: "claim it with --session=<you>" }, "worker-capture");
  assert.match(got, /You are `worker-capture`/);
  assert.match(got, /--session=worker-capture/,
    "`<you>` must be SUBSTITUTED, not merely explained -- an agent handed a placeholder still has to "
    + "edit the command, and the first engineer woken by this system stopped and asked a human instead");
  assert.doesNotMatch(got, /<you>/, "no placeholder may survive into the prompt");
});

test("the woken session is told not to wait on a human, and who to ask instead", () => {
  const got = addressed({ session: "engineers", prompt: "do the thing" }, "worker-judge");
  assert.match(got, /nobody is at this terminal/);
  assert.match(got, /product-manager/,
    "agent-practices routes row questions to product-manager; an agent that blocks on a human it cannot "
    + "reach has stopped, which is the failure this whole design exists to avoid");
});

test("the order's own text survives intact -- the prefix adds, never replaces", () => {
  const got = addressed({ session: "reviewer", prompt: "Draft #1630 needs a verdict." }, "reviewer");
  assert.ok(got.includes("Draft #1630 needs a verdict."));
});

test("a wake older than the window is offered again", () => {
  const old = `${Date.now() - WAKE_TTL_MS - 1}\tengineers/ready-row-unclaimed/1433`;
  assert.deepEqual([...readLedger("x", () => old)], [],
    "a stale wake must not keep a live cause silent -- that is how #1433 sat Ready overnight");
});

test("a wake inside the window still suppresses, so a tick does not spam", () => {
  const fresh = `${Date.now() - 1000}\tengineers/ready-row-unclaimed/1433`;
  assert.deepEqual([...readLedger("x", () => fresh)], ["engineers/ready-row-unclaimed/1433"]);
});

test("a PRE-TTL line has unknown age, so it expires rather than silencing a cause for ever", () => {
  assert.deepEqual([...readLedger("x", () => "engineers/ready-row-unclaimed/1433")], [],
    "the old format carried no time; keeping those live is the bug, discarding them re-wakes everything "
    + "at once, and expiring them is the honest reading of a wake whose age cannot be known");
});

test("the window is long enough that an agent reading a brief is never interrupted", () => {
  assert.ok(WAKE_TTL_MS >= 10 * 60 * 1000, "shorter than ten minutes re-prompts mid-turn");
  assert.ok(WAKE_TTL_MS <= 60 * 60 * 1000,
    "longer than an hour and a wake that did not stick costs a night, which is the bug being fixed");
});

test("deliveryCounts spans the WHOLE ledger, not the live window", () => {
  const ancient = Date.now() - 10 * WAKE_TTL_MS;
  const raw = [`${ancient}\tk`, `${ancient + 1000}\tk`, `${ancient + 2000}\tk`].join("\n");
  assert.equal(deliveryCounts("x", () => raw).get("k"), 3,
    "reading only the live window would report 1 for a cause on its fortieth attempt");
});

test("a gap longer than RUN_IDLE_RESET_MS starts the count again", () => {
  const first = Date.now() - 5 * RUN_IDLE_RESET_MS;
  const raw = [`${first}\tk`, `${first + 1000}\tk`,
    `${first + 1000 + RUN_IDLE_RESET_MS + 1}\tk`].join("\n");
  assert.equal(deliveryCounts("x", () => raw).get("k"), 1,
    "nobody was told for over two hours -- that is a new run, not the third attempt of an old one");
});

test("the idle reset measures DELIVERY silence, not cause silence", () => {
  assert.ok(RUN_IDLE_RESET_MS > JUDGMENT_TTL_MS,
    "shorter than the judgment TTL and the cap could never be reached by a judgment cause; EQUAL to it "
    + "and a gap of exactly one TTL both re-offers the cause and fails to reset (#2227)");
  assert.ok(RUN_IDLE_RESET_MS >= 6 * WAKE_TTL_MS,
    "and it must exceed a full run of wake-TTL deliveries, or a stuck cause resets mid-run");
});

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
  const live = (now: number) => readLedger("x", () => `${first}\tk-key/judgment-cause/1`, now,
    new Set(["judgment-cause"])).size;
  assert.equal(live(at - 1), 1, "one millisecond inside the window the answer still stands");
  assert.equal(live(at), 0, "at exactly the TTL the cause is re-offered -- this is the boundary");
  const exact = runOfDeliveries(first, Array(GAPS_IN_A_TRIPPED_RUN).fill(JUDGMENT_TTL_MS));
  assert.equal(deliveryCounts("x", () => exact).get("k"), MAX_DELIVERIES,
    "six deliveries a re-offer apart are ONE run, so the breaker trips");
});

test("delivery drift on top of the re-offer interval does not reset the run either", () => {
  const first = Date.now() - 10 * RUN_IDLE_RESET_MS;
  const drifted = runOfDeliveries(first, Array(GAPS_IN_A_TRIPPED_RUN).fill(JUDGMENT_TTL_MS + 60_000));
  assert.equal(deliveryCounts("x", () => drifted).get("k"), MAX_DELIVERIES,
    "a minute of drift per gap is still the same standing cause");
  const barely = runOfDeliveries(first, Array(GAPS_IN_A_TRIPPED_RUN).fill(JUDGMENT_TTL_MS + 1));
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
  const { sent, stuck } = deliver([{ session: "reviewer", causeKey: "k1", prompt: "p" }],
    agents({ reviewer: "idle" }), ROSTER,
    { run: (a: string[]) => { calls.push(a); return ""; }, record: () => {}, counts });
  assert.deepEqual(sent, []);
  assert.deepEqual(calls, [], "an agent that has ignored this six times must not be prompted a seventh");
  assert.match(stuck[0], /k1: delivered 6 times and the cause is still true/);
});

test("a cause below the limit is still delivered", () => {
  const counts = new Map([["k1", MAX_DELIVERIES - 1]]);
  const { sent, stuck } = deliver([{ session: "reviewer", causeKey: "k1", prompt: "p" }],
    agents({ reviewer: "idle" }), ROSTER, { run: () => "", record: () => {}, counts });
  assert.deepEqual(stuck, []);
  assert.deepEqual(sent, ["reviewer <- k1"]);
});

test("#2685: an outage-marked capped cause is named in `outaged`, never `stuck`", () => {
  const counts = new Map([["k1", MAX_DELIVERIES]]);
  const { sent, stuck, outaged } = deliver(
    [{ session: "reviewer", causeKey: "k1", prompt: "p", outageNow: true }],
    agents({ reviewer: "idle" }), ROSTER, { run: () => "", record: () => {}, counts });
  assert.deepEqual(sent, []);
  assert.deepEqual(stuck, [], "not handed to escalateStuck's input at all");
  assert.deepEqual(outaged, ["k1"]);
});

test("#2685: an outage-marked cause is STILL not retried -- MAX_DELIVERIES caps it either way", () => {
  const calls: string[][] = [];
  const counts = new Map([["k1", MAX_DELIVERIES]]);
  deliver([{ session: "reviewer", causeKey: "k1", prompt: "p", outageNow: true }],
    agents({ reviewer: "idle" }), ROSTER,
    { run: (a: string[]) => { calls.push(a); return ""; }, record: () => {}, counts });
  assert.deepEqual(calls, [], "outageNow changes WHERE a capped cause is reported, never whether it is retried");
});

test("#2685: several DIFFERENT causes marked outageNow in the same run are named TOGETHER, not one stuck row each", () => {
  const counts = new Map([["k1", MAX_DELIVERIES], ["k2", MAX_DELIVERIES]]);
  const { stuck, outaged } = deliver(
    [{ session: "reviewer", causeKey: "k1", prompt: "p1", outageNow: true },
      { session: "ceo", causeKey: "k2", prompt: "p2", outageNow: true }],
    agents({ reviewer: "idle" }), ROSTER, { run: () => "", record: () => {}, counts });
  assert.deepEqual(stuck, [], "ZERO of them reach escalateStuck's input");
  assert.deepEqual(outaged, ["k1", "k2"], "both named, as ONE outage batch rather than two stuck rows");
});

test("#2685: an unmarked cause at the cap is unaffected -- outageNow is opt-in, not a new default", () => {
  const counts = new Map([["k1", MAX_DELIVERIES]]);
  const { stuck, outaged } = deliver([{ session: "reviewer", causeKey: "k1", prompt: "p" }],
    agents({ reviewer: "idle" }), ROSTER, { run: () => "", record: () => {}, counts });
  assert.deepEqual(outaged, []);
  assert.match(stuck[0], /k1: delivered 6 times and the cause is still true/,
    "an ordinary capped cause reads exactly as it always has");
});

test("every delivery CLEARS the session's context before prompting it", () => {
  const calls: string[][] = [];
  deliver([{ session: "reviewer", causeKey: "k", prompt: "p" }], agents({ reviewer: "idle" }), ROSTER,
    { run: (a: string[]) => { calls.push(a); return ""; }, record: () => {} });
  assert.equal(calls[0][5], "/clear", "the clear must come FIRST, or the order pays the old context");
});

test("a REFUSED clear still delivers -- expensive beats undelivered -- and is reported on the DELIVERED line, not as UNDELIVERED (#3546)", () => {
  const calls: string[][] = [];
  const run = (args: string[]) => {
    calls.push(args);
    if (args[5] === "/clear") throw new Error("agent_blocked");
    return "";
  };
  const { sent, refused } = deliver([{ session: "reviewer", causeKey: "k", prompt: "p" }],
    agents({ reviewer: "idle" }), ROSTER, { run, record: () => {} });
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
  assert.deepEqual([...readLedger("x", () => stale, Date.now(), judgment)],
    ["orchestrator/lane-backlog-unpromoted/lane:orchestrator/1"],
    "re-asking buys a model turn to reach a conclusion somebody already reached");
});

test("a judgment cause DOES eventually expire -- durable is not eternal", () => {
  const ancient = `${Date.now() - JUDGMENT_TTL_MS - 1}\tproduct-manager/ready-queue-empty/22`;
  assert.deepEqual([...readLedger("x", () => ancient, Date.now(), new Set(["ready-queue-empty"]))], [],
    "an empty shelf nobody may be asked about again is an org that stops, and it did");
});

test("the judgment window is LONGER than the action one, or the exemption means nothing", () => {
  assert.ok(JUDGMENT_TTL_MS > WAKE_TTL_MS * 3,
    "#1699 measured six futile turns over two hours at the action expiry; a judgment window that does "
    + "not clear that span buys nothing and this file would be pinning a distinction with no difference");
});

test("an ACTION cause still expires -- a wake that did not stick must be re-offered", () => {
  const stale = `${Date.now() - WAKE_TTL_MS * 3}\tengineers/ready-row-unclaimed/1433`;
  assert.deepEqual([...readLedger("x", () => stale, Date.now(), new Set(["lane-backlog-unpromoted"]))], [],
    "#1433 sat Ready overnight because a spent key silenced it for ever -- that must still expire");
});

test("the state is in the KEY, so a real change still reaches the owner at once", () => {
  const judgment = new Set(["lane-backlog-unpromoted"]);
  const stale = `${Date.now() - WAKE_TTL_MS * 3}\torchestrator/lane-backlog-unpromoted/lane:orchestrator/1`;
  const live = readLedger("x", () => stale, Date.now(), judgment);
  assert.ok(!live.has("orchestrator/lane-backlog-unpromoted/lane:orchestrator/2"),
    "a lane that grew is a new question and must not inherit the old answer's silence");
});

/**
 * THE NINE HOURS THIS COST. `MAX_DELIVERIES` exists to stop a cause that keeps coming back and going
 * nowhere. It counted every delivery a key had ever had -- so when `ceo/ready-row-unclaimed/1452` spent
 * all six of its deliveries in the morning while B4 genuinely blocked the row behind an open PR, and that
 * PR then merged, the row became claimable and the cap kept it silent for the rest of the day. It was the
 * queue's ONLY actionable job; eight agents sat idle behind it.
 *
 * A TIME WINDOW WAS TRIED FIRST AND CANNOT WORK: those six deliveries span 2h10m, because each waits out
 * the 20-minute liveness TTL, so any window wide enough for the cap to trigger still contains them. The
 * signal is not age. It is whether the cause STOPPED being true and started again -- and from the ledger
 * alone, a gap in DELIVERY is indistinguishable from a gap in EMISSION. So emission is written down.
 * @param lines the ledger lines, each without its newline
 */
const ledgerOf = (lines: string[]) => lines.join("\n") + "\n";

test("a RESET marker ends the run and the count starts again at zero", () => {
  const key = "ceo/ready-row-unclaimed/1452";
  const six = ledgerOf(Array.from({ length: MAX_DELIVERIES }, (_, i) => `${1000 + i}\t${key}`));
  assert.equal(deliveryCounts("x", (() => six) as never).get(key), MAX_DELIVERIES,
    "the control: six deliveries read as six, which is what silenced #1452 all day");
  const afterReset = deliveryCounts("x", (() => six + `9000\t${RESET}\t${key}\n`) as never);
  assert.equal(afterReset.get(key), 0, "the cause went away; the run it earned that cap in is over");
});

test("deliveries AFTER a reset count again, so a genuinely stuck cause is still caught", () => {
  const key = "engineers/ready-row-unclaimed/77";
  const raw = ledgerOf([`1\t${key}`, `2\t${key}`, `3\t${RESET}\t${key}`, `4\t${key}`, `5\t${key}`]);
  assert.equal(deliveryCounts("x", (() => raw) as never).get(key), 2,
    "a reset is not an amnesty -- the new run counts from zero and can reach the cap on its own");
});

test("endedRuns names only causes that STOPPED being emitted -- never one still on offer", () => {
  const io = { store: "a\nb\nc\n" };
  const read = (() => io.store) as never;
  const write = ((_p: string, data: string) => { io.store = data; }) as never;
  assert.deepEqual(endedRuns(["a", "b", "c"], "x", { read, write }), [],
    "every key still emitted: nothing has ended, and resetting here would un-cap a live nag");
  assert.deepEqual(endedRuns(["a"], "x", { read, write }), ["b", "c"],
    "b and c were emitted last tick and are gone now -- their runs are over");
  assert.deepEqual(endedRuns(["a"], "x", { read, write }), [],
    "and they are not reported twice: the store now says only `a` was emitted");
});

test("a first run with no remembered set ends nothing", () => {
  const missing = (() => { const e = new Error("nope") as NodeJS.ErrnoException; e.code = "ENOENT"; throw e; }) as never;
  assert.deepEqual(endedRuns(["a"], "x", { read: missing, write: (() => {}) as never }), [],
    "an absent store is a first tick, not a claim that every cause just ended");
});

test("the #1452 sequence end to end: capped, cause clears, offered again", () => {
  const key = "ceo/ready-row-unclaimed/1452";
  let ledger = ledgerOf(Array.from({ length: MAX_DELIVERIES }, (_, i) => `${1000 + i}\t${key}`));
  const order = { session: "ceo", cause: "ready-row-unclaimed", subject: "row-1452",
    discriminator: "1452", prompt: "claim it", causeKey: key };
  const agents = [{ label: "ceo", name: "ceo", status: "idle" }];

  const store = { s: `${key}\n` };
  for (const ended of endedRuns([], "x",
    { read: (() => store.s) as never, write: ((_p: string, d: string) => { store.s = d; }) as never })) {
    ledger += `9000\t${RESET}\t${ended}\n`;
  }
  assert.equal(deliveryCounts("x", (() => ledger) as never).get(key), 0);

  const { sent, stuck } = deliver([order], agents, ["ceo"],
    { run: (() => "") as never, record: () => {}, counts: deliveryCounts("x", (() => ledger) as never) });
  assert.deepEqual(stuck, [], "this is the nine hours: it was reported STUCK instead of woken");
  assert.equal(sent.length, 1);
});

test("the escalation line names someone OTHER than the recipient, for every session", () => {
  const order = { session: "x", cause: "c", subject: "s", discriminator: "d",
    prompt: "do the thing", causeKey: "k" };
  for (const label of ["product-manager", "ceo", "worker-judge", "orchestrator", "reviewer"]) {
    const text = addressed(order, label);
    const named = text.match(/message `([^`]+)`/)?.[1];
    assert.notEqual(named, label, `${label} is told to message itself, which is a dead end`);
  }
  assert.match(addressed(order, "product-manager"), /message `ceo`/,
    "product-manager's own onward route in the routing rule");
  assert.match(addressed(order, "ceo"), /the chairman on the row itself -- no session can message them/,
    "ceo's route is the chairman, who has no session -- say that rather than name something unreachable");
  assert.match(addressed(order, "worker-judge"), /message `product-manager`/,
    "and everyone else still goes to the first reader for rows");
});

test("a session herdr calls `blocked` is named, so asking a human cannot be silent", () => {
  assert.deepEqual(blockedSessions([
    { label: "worker-capture", status: "blocked" },
    { label: "ceo", status: "idle" },
    { label: "worker-judge", status: "working" },
  ]), ["worker-capture"]);
});

test("no session is named when none is blocked, including a full and busy roster", () => {
  assert.deepEqual(blockedSessions([]), [], "an empty roster names nobody");
  assert.deepEqual(blockedSessions(WAKEABLE.map((status, i) => ({ label: `s${i}`, status }))), [],
    "every WAKEABLE status is the ordinary state and must never be reported");
  assert.deepEqual(blockedSessions([{ label: "a", status: "working" }, { label: "b", status: "unknown" }]), [],
    "`working` is the org doing its job; `unknown` is herdr not knowing, which is not the same claim as "
    + "a session stopped on a question and must not be reported as one");
});

test("several blocked sessions are all named, in the order herdr gave them", () => {
  assert.deepEqual(blockedSessions([
    { label: "reviewer", status: "blocked" },
    { label: "ceo", status: "idle" },
    { label: "worker-tooling", status: "blocked" },
  ]), ["reviewer", "worker-tooling"],
  "reporting only the first would leave the second exactly as invisible as before");
});

test("the preamble refuses a question as an ending, and says what to do instead", () => {
  const out = addressed({ prompt: "Do the thing." } as never, "product-manager");
  assert.match(out, /ENDING YOUR TURN WITH A QUESTION IS THE SAME AS STOPPING/);
  assert.match(out, /IF THE ACTION IS IN YOUR LANE, TAKE IT AND REPORT WHAT YOU DID/,
    "refusing the question is half an instruction -- it must name the alternative");
  assert.match(out, /answer:<session>/,
    "and for work that is genuinely not yours, route it rather than ask about it");
});

test("it names polling as the specific waste it is", () => {
  const out = addressed({ prompt: "Do the thing." } as never, "product-manager");
  assert.match(out, /polling a pull request for a verdict that has its own cause/);
  assert.match(out, /The gate will bring you back when something changes/,
    "a session must know that ending its turn is safe, or refusing to ask just becomes refusing to stop");
});

afterEach(() => forgetActivation());

test("a stuck cause labels its row answer:ceo", () => {
  const world = forge(1234, 1235);
  const out: string[] = [];
  const labelled = escalateStuck(["ceo/lane-backlog-unpromoted/row-1234: delivered 6 times"], undefined, (line: string) => out.push(line));
  assert.deepEqual(labelled, [1234]);
  assert.deepEqual(world.rows.get(1234)?.labels, ["answer:ceo"], "the stuck cause's row, and only it, carries the label");
  assert.deepEqual(world.rows.get(1235)?.labels, [], "another row is left alone");
  assert.match(out.join(""), /ESCALATED #1234/);
});

test("a causeKey naming no row is reported, never guessed at", () => {
  const world = forge(0, 1234);
  const out: string[] = [];
  const labelled = escalateStuck(["ceo/chairman-blocked/0: delivered 6 times"], undefined, (line: string) => out.push(line));
  assert.deepEqual(labelled, []);
  assert.match(out.join(""), /names no row/);
  assert.deepEqual([...world.rows.values()].map((row) => row.labels), [[], []], "no row of the tracker was labelled");
  assert.deepEqual(world.calls, [], "and the tracker was not asked anything");
});

test("stuckRowOf reads row- and pr- keys and nothing else", () => {
  assert.equal(stuckRowOf("ceo/lane-backlog-unpromoted/row-1234"), 1234);
  assert.equal(stuckRowOf("reviewer/draft-awaiting-verdict/pr-1837/abc12345"), 1837);
  assert.equal(stuckRowOf("product-manager/ready-queue-empty/3"), null);
  assert.equal(stuckRowOf("ceo/org-stalled/55"), null);
});

test("a refused label is reported, never swallowed", () => {
  const world = forge(9);
  world.failures.set("addLabelToRow", new Error("HTTP 403: forbidden"));
  const out: string[] = [];
  const labelled = escalateStuck(["x/y/row-9: delivered 6 times"], undefined, (line: string) => out.push(line));
  assert.match(out.join(""), /COULD NOT ESCALATE #9: HTTP 403/);
  assert.deepEqual(labelled, [], "a row that could not be labelled is not reported as escalated");
  assert.deepEqual(world.rows.get(9)?.labels, []);
});

/**
 * A handoff's identity is its target and text, since there is no GitHub state to derive a causeKey from, so the same words sent twice share an id. A refused handoff stays queued, because the author is gone and nothing else holds a copy.
 */
const HANDOFF = { id: handoffId("reviewer", "Draft #1963"), session: "reviewer",
  prompt: "Draft #1963", queuedAt: 1_000 };

/** A `run` that records every herdr invocation and never refuses. */
function recorder(): { run: (a: string[]) => string; calls: string[][] } {
  const calls: string[][] = [];
  return { run: (a: string[]) => { calls.push(a); return ""; }, calls };
}

test("an authored order's identity is its TARGET and its TEXT, and nothing else", () => {
  assert.equal(handoffId("reviewer", "Draft #1963"), handoffId("reviewer", "Draft #1963"));
  assert.notEqual(handoffId("reviewer", "Draft #1963"), handoffId("reviewer", "Draft #1965"));
  assert.notEqual(handoffId("reviewer", "Draft #1963"), handoffId("reviewer-2", "Draft #1963"));
  assert.match(handoffId("reviewer", "x"), /^handoff\/reviewer\/[0-9a-f]{8}$/,
    "and it names the target in the clear, so a queue is readable by eye");
});

test("the queue sits beside the ledger, under the SAME --ledger both halves are given", () => {
  assert.equal(handoffQueuePath("/var/x/wake-ledger"), `/var/x/${HANDOFF_QUEUE_FILE}`);
  assert.equal(ledgerPathFrom(["--ledger=/tmp/l"]), "/tmp/l");
  assert.equal(ledgerPathFrom([]), join(homeHostConfig().stateDir ?? "", "wake-ledger"));
});

test("queueing APPENDS -- two authors at once both land, with no lock between them", () => {
  const writes: { path: string; data: string; opts: unknown }[] = [];
  const entry = queueHandoff("/q/handoffs", {
    session: "reviewer", prompt: "Draft #1963", now: 1_000,
    write: ((p: string, d: string, o: unknown) => { writes.push({ path: p, data: d, opts: o }); }) as never,
    mkdir: (() => undefined) as never,
  });
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].opts, { flag: "a" }, "O_APPEND, not read-modify-write: there is no lock");
  assert.equal(JSON.parse(writes[0].data).id, entry.id);
  assert.equal(entry.queuedAt, 1_000, "and the entry carries when it started waiting");
});

test("a duplicate collapses on READ, and the FIRST queuedAt survives", () => {
  const raw = [JSON.stringify({ ...HANDOFF, queuedAt: 1_000 }),
    JSON.stringify({ ...HANDOFF, queuedAt: 9_000 })].join("\n");
  const got = readHandoffs("q", (() => raw) as never);
  assert.equal(got.length, 1);
  assert.equal(got[0].queuedAt, 1_000);
});

test("a missing queue is empty; an unreadable one is NOT, and a malformed line THROWS", () => {
  const enoent = Object.assign(new Error("no such file"), { code: "ENOENT" });
  assert.deepEqual(readHandoffs("/nonexistent", (() => { throw enoent; }) as never), [],
    "nobody has queued anything yet -- the ordinary case");
  assert.throws(() => readHandoffs("/unreadable",
    (() => { throw Object.assign(new Error("denied"), { code: "EACCES" }); }) as never), /denied/);
  assert.throws(() => readHandoffs("q", (() => '{"session":"reviewer"}') as never),
    /missing id\/session\/prompt/);
});

test("A REFUSED HANDOFF STAYS QUEUED -- the assertion the whole row is about", () => {
  const { run, calls } = recorder();
  const dropped: string[][] = [];
  const out = deliverHandoffs([HANDOFF], agents({ reviewer: "working" }), ROSTER,
    { run, queuePath: "/q", drop: ((_p: string, ids: string[]) => dropped.push(ids)) as never });

  assert.deepEqual(out.sent, []);
  assert.deepEqual(out.refused, [`${HANDOFF.id}: "reviewer" is working`]);
  assert.deepEqual(dropped.flat(), [], "NOTHING was removed from the queue");
  assert.deepEqual(calls, [], "and the busy session was not typed at -- the refusal is load-bearing");
  assert.deepEqual([...out.busied], []);
});

test("a delivered handoff is CLEARED first, then prompted, then and only then dropped", () => {
  const { run, calls } = recorder();
  const dropped: string[][] = [];
  const out = deliverHandoffs([HANDOFF], agents({ reviewer: "idle" }), ROSTER,
    { run, queuePath: "/q", now: 1_000,
      drop: ((_p: string, ids: string[]) => dropped.push(ids)) as never });

  assert.deepEqual(out.sent, [`reviewer <- ${HANDOFF.id}`]);
  assert.deepEqual(out.refused, []);
  const verbs = calls.map((a) => a.slice(2).join(" "));
  assert.equal(verbs[0], "agent prompt reviewer /clear", "the clear is why this command exists at all");
  assert.match(String(verbs.at(-1)), /^agent prompt reviewer You are `reviewer`/,
    "and the order arrives addressed, exactly as one the gate derived would");
  assert.deepEqual(dropped, [[HANDOFF.id]]);
  assert.deepEqual([...out.busied], ["reviewer"],
    "and the session is marked busy, so the gate's own orders this tick go elsewhere");
});

test("a delivered order tells its reader HOW LONG it waited", () => {
  const order = handoffOrder(HANDOFF, HANDOFF.queuedAt + 40 * 60_000);
  assert.equal(order.session, "reviewer");
  assert.equal(order.causeKey, HANDOFF.id);
  assert.ok(order.prompt.startsWith("Draft #1963"), "the author's own words come first, unaltered");
  assert.match(order.prompt, /Queued 40 minute\(s\) ago/);
  assert.match(order.prompt, /a head may have moved since/);
});

test("DELIVERY APPENDS, so nothing a concurrent author wrote can be collateral of it", () => {
  const writes: { data: string; opts: unknown }[] = [];
  dropHandoffs("/q", [HANDOFF.id], { now: 5_000,
    write: ((_p: string, d: string, o: unknown) => writes.push({ data: d, opts: o })) as never });

  assert.equal(writes.length, 1, "one short write, which is what makes O_APPEND atomic");
  assert.deepEqual(writes[0].opts, { flag: "a" },
    "THE ASSERTION THE FIX IS: no truncating write exists on this path at all");
  assert.deepEqual(JSON.parse(writes[0].data.trim()), { delivered: HANDOFF.id, at: 5_000 });
});

test("the reviewer's own reproduction: an append DURING the drop survives it", () => {
  const onDisk: string[] = [JSON.stringify(HANDOFF)];
  const racer = { id: "handoff/ceo/deadbeef", session: "ceo", prompt: "later", queuedAt: 2_000 };
  dropHandoffs("/q", [HANDOFF.id], {
    write: ((_p: string, data: string) => {
      onDisk.push(JSON.stringify(racer));
      onDisk.push(data.trim());
    }) as never,
  });

  const left = readHandoffs("/q", (() => onDisk.join("\n")) as never);
  assert.deepEqual(left.map((h) => h.id), [racer.id],
    "the delivered order is retired and the order queued during the tick is still there");
});

test("a delivered line retires only what PRECEDES it -- the same order sent again is live", () => {
  const again = { ...HANDOFF, queuedAt: 9_000 };
  const raw = [JSON.stringify(HANDOFF), JSON.stringify({ delivered: HANDOFF.id, at: 5_000 }),
    JSON.stringify(again)].join("\n");
  assert.deepEqual(readHandoffs("q", (() => raw) as never), [again],
    "and it carries the SECOND queuedAt -- this is a new wait, not a resumed one");

  const done = [JSON.stringify(HANDOFF), JSON.stringify({ delivered: HANDOFF.id, at: 5_000 })].join("\n");
  assert.deepEqual(readHandoffs("q", (() => done) as never), [],
    "the control: delivered and not re-sent reads as an empty queue");
});

test("dropping nothing writes nothing -- an empty delivery never touches the queue", () => {
  const writes: unknown[] = [];
  dropHandoffs("/q", [], { write: ((...args: unknown[]) => { writes.push(args); }) as never });
  assert.deepEqual(writes, [], "an empty delivery must not write");
});

test("ON A REAL FILE: queue, queue again mid-tick, deliver one -- and the other is still there", () => {
  const dir = mkdtempSync(join(tmpdir(), "wake-handoffs-"));
  try {
    const path = join(dir, HANDOFF_QUEUE_FILE);
    const first = queueHandoff(path, { session: "reviewer", prompt: "Draft #1963", now: 1_000 });
    const beingDelivered = readHandoffs(path);
    const second = queueHandoff(path, { session: "ceo", prompt: "later", now: 2_000 });
    dropHandoffs(path, beingDelivered.map((h) => h.id));

    assert.deepEqual(readHandoffs(path).map((h) => h.id), [second.id],
      "the delivered order is gone and the one queued during the tick survived it");
    assert.match(readFileSync(path, "utf8"), new RegExp(`"delivered":"${first.id.replace(/\//g, "\\/")}"`),
      "and the delivery is recorded as a line of its own, never as a line removed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an order nobody ever takes is NAMED, never silently held", () => {
  const now = 10 * 60 * 60 * 1000;
  const fresh = { ...HANDOFF, queuedAt: now - 60_000 };
  const old = { ...HANDOFF, id: "handoff/ceo/1", queuedAt: now - HANDOFF_STALE_MS - 1 };
  assert.deepEqual(staleHandoffs([fresh], now).map((h) => h.id), [],
    "a minute old is the ordinary case, and must not be shouted about");
  assert.deepEqual(staleHandoffs([fresh, old], now).map((h) => h.id), ["handoff/ceo/1"]);
});

test("A QUIET GATE STILL RUNS wake WHEN AN ORDER IS QUEUED", () => {
  assert.deepEqual(afterGate(GATE.QUIET), { deliver: false, exit: TICK_EXIT.QUIET },
    "an empty queue is still a quiet tick");
  assert.deepEqual(afterGate(GATE.QUIET, { queued: 0 }), { deliver: false, exit: TICK_EXIT.QUIET });
  const queued = afterGate(GATE.QUIET, { queued: 2 });
  assert.equal(queued.deliver, true);
  assert.match(String(queued.why), /2 authored order\(s\) are queued/);
  assert.equal(afterGate(GATE.CANNOT_ASK, { queued: 2 }).deliver, false,
    "a gate that could not ask still stops the tick -- a queued order is not a reason to guess");
});

test("an empty stdin is NOT a quiet tick while an order is queued", () => {
  assert.equal(nothingToDeliver([], []), true, "no orders and no queue really is a quiet tick");
  assert.equal(nothingToDeliver([], [HANDOFF]), false, "a queued order is work with no gate order behind it");
  assert.equal(nothingToDeliver([{ causeKey: "k" }], []), false);
});

/** `count` orders for one session, `gap` minutes apart, oldest first.
 * @param session the session every order is addressed to
 * @param count how many orders to make
 * @param now the clock the orders' ages are measured from, in milliseconds
 * Orders for one session go out as one delivery, because `deliver` marks a session working once it accepts a prompt, so one order per tick would starve the rest.
 * @param gap minutes between consecutive orders, the newest being one gap old
 */
function backlogOf(session: string, count: number, now: number, gap = 10): {
  id: string; session: string; prompt: string; queuedAt: number;
}[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `handoff/${session}/${String(index).padStart(4, "0")}`,
    session,
    prompt: `report ${index}`,
    queuedAt: now - (count - index) * gap * 60_000,
  }));
}

test("ONE DIALECT FOR A WAIT: minutes under the hour, hours above it", () => {
  assert.equal(waitedFor(40 * 60_000), "40 minute(s)");
  assert.equal(waitedFor(0), "0 minute(s)");
  assert.equal(waitedFor(-5), "0 minute(s)", "a clock that went backwards is not a negative wait");
  assert.equal(waitedFor(-2 * 3_600_000), "0 minute(s)",
    "and the magnitude that actually distinguishes the clamp: unclamped this reads -120 minute(s)");
  assert.equal(waitedFor(9.7 * 3_600_000), "9.7h", "the reading this row was filed on");
  assert.equal(waitedFor(60 * 60_000), "1.0h", "and the boundary belongs to hours");
});

test("THE BACKLOG IS A READING PER TARGET: count, oldest, and how many are stale", () => {
  const now = 10 * 60 * 60 * 1000;
  const got = handoffBacklog([...backlogOf("product-manager", 57, now),
    ...backlogOf("ceo", 1, now, 1)], now);

  assert.equal(got.length, 2, "one row per target, never one per order");
  assert.deepEqual(got.map((b) => b.session), ["product-manager", "ceo"],
    "WORST FIRST: the session whose oldest order has waited longest is the one to look at, and a "
    + "name sort would put `ceo` first");
  assert.equal(got[0].waiting, 57);
  assert.equal(waitedFor(got[0].oldestMs), "9.5h", "57 orders 10 minutes apart");
  assert.equal(got[0].stale, 46, "and how many of them passed the two-hour line");
  assert.equal(got[1].waiting, 1);
  assert.equal(got[1].stale, 0, "a one-minute-old order is the ordinary case");
});

test("equal ages sort by NAME, so the same queue prints the same way twice", () => {
  const now = 1_000_000;
  const same = [{ id: "a", session: "zzz", prompt: "x", queuedAt: now - 5 },
    { id: "b", session: "aaa", prompt: "x", queuedAt: now - 5 }];
  assert.deepEqual(handoffBacklog(same, now).map((b) => b.session), ["aaa", "zzz"]);
  assert.deepEqual(handoffBacklog([...same].reverse(), now).map((b) => b.session), ["aaa", "zzz"]);
});

test("THE TICK REPORTS THE COUNT AND THE OLDEST AGE -- the row's own Acceptance", () => {
  const now = 10 * 60 * 60 * 1000;
  const lines = backlogReport(handoffBacklog(backlogOf("product-manager", 57, now), now)).join("");

  assert.match(lines, /QUEUE BACKLOG product-manager: 57 authored order\(s\) waiting/,
    "the count, per session, in the tick's own output rather than in a cache file read by hand");
  assert.match(lines, /oldest 9\.5h/, "and how long the oldest has waited");
  assert.match(lines, /46 over 2h/);
  assert.match(lines, /BETWEEN TASKS/,
    "with the one thing a count does not say: delivery waits on a state the TARGET controls");
  assert.doesNotMatch(lines, /handoff\/product-manager\/0001/,
    "and not 57 lines of ids, which is the shape that said nothing");
});

test("THE CONTROL: A QUIET QUEUE REPORTS NOTHING", () => {
  assert.deepEqual(handoffBacklog([]), []);
  assert.deepEqual(backlogReport([]), []);
  assert.deepEqual(backlogReport(handoffBacklog([])), []);
});

test("a backlog with nothing stale is reported WITHOUT the stalled-inbox warning", () => {
  const now = 10 * 60 * 60 * 1000;
  const fresh = backlogReport(handoffBacklog(backlogOf("reviewer", 2, now, 1), now)).join("");
  assert.match(fresh, /QUEUE BACKLOG reviewer: 2 authored order\(s\) waiting/);
  assert.doesNotMatch(fresh, /over 2h/);
  assert.doesNotMatch(fresh, /BETWEEN TASKS/);
});

test("57 ORDERS FOR ONE SESSION ARE ONE DELIVERY, NOT 57 -- and all 57 are retired", () => {
  const { run, calls } = recorder();
  const now = 10 * 60 * 60 * 1000;
  const out = deliverHandoffs(backlogOf("product-manager", 57, now),
    agents({ "product-manager": "idle" }), ROSTER, { run, now, queuePath: undefined });

  assert.equal(out.sent.length, 1, "one wake");
  assert.deepEqual(out.refused, [], "and nothing refused for being behind a session this tick just woke");
  assert.equal(out.ids.length, 57, "carrying every one of them");
  assert.equal(calls.filter((a) => a.includes("/clear")).length, 1,
    "AND CLEARED ONCE. 57 clears would have erased the context each previous order created (#1966)");
  const prompt = String(calls.at(-1)?.at(-1));
  assert.match(prompt, /57 ORDERS WERE QUEUED FOR YOU AND ARRIVE TOGETHER/);
  assert.match(prompt, /ORDER 1 of 57, queued 9\.5h ago/, "oldest first, each with its own age");
  assert.match(prompt, /ORDER 57 of 57, queued 10 minute\(s\) ago/);
  assert.match(prompt, /report 0\b/, "and every author's own words are in it");
  assert.match(prompt, /report 56\b/);
});

test("ONE order is still ONE order, with its own id and its own wording", () => {
  const [only] = handoffBatches([HANDOFF], { now: HANDOFF.queuedAt + 40 * 60_000 });
  assert.equal(only.causeKey, HANDOFF.id, "not `batch-of-1`");
  assert.deepEqual(only.ids, [HANDOFF.id]);
  assert.equal(only.prompt, handoffOrder(HANDOFF, HANDOFF.queuedAt + 40 * 60_000).prompt,
    "byte-for-byte the sentence this file has printed since #1966");
  assert.doesNotMatch(only.prompt, /ARRIVE TOGETHER/);
});

test("A BATCH IS BOUNDED BY BYTES, AND THE KERNEL IS WHY", () => {
  assert.equal(PROMPT_ARG_MAX, 131_072);
  assert.ok(HANDOFF_BATCH_BYTES * 2 <= PROMPT_ARG_MAX,
    "and the budget leaves the ceiling above it, because a single oversized order is taken anyway");

  const now = 10 * 60 * 60 * 1000;
  const big = backlogOf("product-manager", 40, now).map((h) => ({ ...h, prompt: "x".repeat(4_000) }));
  const [batch] = handoffBatches(big, { now, budget: HANDOFF_BATCH_BYTES });
  assert.equal(batch.ids.length, 15, "64 KiB of 4,000-byte reports, less what the framing costs");
  assert.ok(Buffer.byteLength(addressed(batch, "product-manager"), "utf8") < PROMPT_ARG_MAX,
    "THE ASSERTION THE BOUND IS FOR: what reaches execFileSync fits in one argument");
  assert.match(batch.prompt, /25 further order\(s\) for you did not fit/);
  assert.match(batch.prompt, /STILL QUEUED; the next tick brings them\. Nothing has been dropped/);
});

test("MANY TINY ORDERS OVERFLOW TOO, AND THE AUTHORED TEXT IS NOT WHAT THE KERNEL COUNTS", () => {
  const now = 10 * 60 * 60 * 1000;
  const tiny = backlogOf("product-manager", 3_000, now, 1).map((h) => ({ ...h, prompt: "x" }));
  const [batch] = handoffBatches(tiny, { now, budget: HANDOFF_BATCH_BYTES });

  assert.equal(batch.ids.length, 1_280,
    "the batch is bounded by what it RENDERS, not by the 3,000 bytes its senders typed -- and the "
    + "EXACT count is pinned because the reserve is deliberately generous: an uncharged TERM (the "
    + "blank line between orders, the widest `of N` the batch can print) is absorbed by that slack "
    + "and hides, until the day somebody spends the slack on a longer header");
  const argv = Buffer.byteLength(addressed(batch, "product-manager"), "utf8");
  assert.ok(argv < PROMPT_ARG_MAX,
    `THE ASSERTION: ${argv} bytes reach execFileSync, under the kernel's ${PROMPT_ARG_MAX}`);
  assert.ok(argv <= HANDOFF_BATCH_BYTES,
    `and the budget bounds the RENDERED delivery: ${argv} bytes rendered against a ${HANDOFF_BATCH_BYTES}`
    + "-byte budget, which is what reserving the wrapper up front buys");
  assert.ok(argv > HANDOFF_BATCH_BYTES / 2,
    "and the bound is not achieved by carrying almost nothing -- a batch that fits by being empty "
    + "would satisfy the lines above and starve the queue it exists to drain");
  assert.match(batch.prompt, /further order\(s\) for you did not fit/,
    "with the remainder named to the reader, because a bound is never a drop");
});

test("A BATCH RESERVES MORE THAN THE WRAPPER IT ACTUALLY RENDERS", () => {
  const now = 10 * 60 * 60 * 1000;
  const three = backlogOf("product-manager", 3, now);
  const [batch] = handoffBatches(three, { now });
  const rendered = addressed(batch, "product-manager");
  const orders = batch.ids.length;
  const body = three.reduce((n, h) => n + Buffer.byteLength(h.prompt, "utf8"), 0);
  const headings = /--- ORDER \d+ of \d+, queued [^\n]+ ---/g;
  const framing = (batch.prompt.match(headings) ?? [])
    .reduce((n, s) => n + Buffer.byteLength(s, "utf8") + "\n".length, 0);
  const wrapper = Buffer.byteLength(rendered, "utf8") - body - framing - (orders - 1) * "\n\n".length;

  assert.equal(orders, 3, "three orders rendered, so the subtraction above is over a real batch");
  assert.ok(wrapper > 0 && wrapper < BATCH_WRAPPER_BYTES,
    `the header and wrapper render ${wrapper} bytes, inside the ${BATCH_WRAPPER_BYTES}-byte reserve`);
});

test("THE BUDGET COUNTS BYTES, AND AN EM DASH COSTS THREE OF THEM", () => {
  const now = 10 * 60 * 60 * 1000;
  const wide = backlogOf("product-manager", 60, now).map((h) => ({ ...h, prompt: "\u2014".repeat(4_000) }));
  assert.equal(Buffer.byteLength(wide[0].prompt, "utf8"), 12_000, "4,000 characters, 12,000 bytes");

  const [batch] = handoffBatches(wide, { now, budget: HANDOFF_BATCH_BYTES });
  assert.equal(batch.ids.length, 5, "five orders of 12,000 bytes fit in 64 KiB; a sixth does not");
  assert.ok(Buffer.byteLength(addressed(batch, "product-manager"), "utf8") < PROMPT_ARG_MAX,
    "THE ASSERTION THE BOUND IS FOR, in the encoding the kernel uses: counting characters here would "
    + "have taken 15 orders, 180,000 bytes, and been refused by execFileSync");
});

test("THE NAME IS SUBSTITUTED AFTER THE BUDGET, SO THE BUDGET HAS TO KNOW HOW WIDE IT IS", () => {
  const now = 10 * 60 * 60 * 1000;
  const withPlaceholder = backlogOf("engineers", 3_000, now, 1)
    .map((h) => ({ ...h, prompt: "<you>".repeat(100) }));
  const [batch] = handoffBatches(withPlaceholder, { now, budget: HANDOFF_BATCH_BYTES, roster: ROSTER });

  const widest = ROSTER.reduce((a, b) => (b.length > a.length ? b : a));
  const argv = Buffer.byteLength(addressed(batch, widest), "utf8");
  assert.ok(argv <= HANDOFF_BATCH_BYTES,
    `THE ASSERTION: ${argv} bytes reach execFileSync after substitution, inside the `
    + `${HANDOFF_BATCH_BYTES}-byte budget -- charged before the fix, this rendered 163,952`);
  assert.ok(argv < PROMPT_ARG_MAX, `and under the kernel's ${PROMPT_ARG_MAX}`);
  assert.ok(argv > HANDOFF_BATCH_BYTES / 2,
    "and the bound is not achieved by carrying almost nothing -- a batch that fits by being empty "
    + "would satisfy both lines above and starve the queue it exists to drain");
  assert.match(batch.prompt, /<you>/,
    "sanity: the placeholder really is still in the body the budget charged, so the substitution "
    + "below is what changes its size");
  assert.doesNotMatch(addressed(batch, widest), /<you>/,
    "and it is all gone after `addressed`, which is why the charge has to anticipate it");

  const inert = withPlaceholder.map((h) => ({ ...h, prompt: "xxxxx".repeat(100) }));
  const [control] = handoffBatches(inert, { now, budget: HANDOFF_BATCH_BYTES, roster: ROSTER });
  assert.ok(control.ids.length > batch.ids.length,
    `the placeholder costs the batch orders: ${batch.ids.length} carried against ${control.ids.length} `
    + "for byte-identical authored text that does not expand");
  assert.ok(Buffer.byteLength(addressed(control, widest), "utf8") <= HANDOFF_BATCH_BYTES,
    "and the control is inside the budget too, so the difference above is the expansion and not a "
    + "batch that was over-charged into fitting");
});

test("A NAMED TARGET IS CHARGED EXACTLY; THE ENGINEER POOL IS CHARGED AT ITS WIDEST", () => {
  assert.equal(targetLabelBytes("reviewer-2"), "reviewer-2".length,
    "a named session renders its own name and nothing else");
  assert.equal(targetLabelBytes("engineers", ROSTER),
    Math.max(...ROSTER.map((label) => label.length)),
    "the pool renders whichever roster member is free, so it is charged at the widest of them");
  assert.ok(Math.max(...ROSTER.map((label) => label.length)) > "engineers".length,
    "and the roster really is wider than the pool's own name, so the line above is not a tautology");
  assert.equal(targetLabelBytes("engineers", []), "<you>".length,
    "an empty roster charges no expansion: with no engineer to route to, `deliver` refuses the batch "
    + "and no argv is ever built");
  assert.equal(targetLabelBytes("ceo"), 3,
    "and a name NARROWER than the placeholder charges its own width, never a negative expansion");
});

test("THE CALL SITE IS CHARGED TOO -- deliverHandoffs budgets against the roster it routes to", () => {
  const now = 10 * 60 * 60 * 1000;
  const queued = backlogOf("engineers", 3_000, now, 1)
    .map((h) => ({ ...h, prompt: "<you>".repeat(100) }));
  const { run, calls } = recorder();

  const out = deliverHandoffs(queued, agents({ "worker-capture": "idle" }), ROSTER, { run, now });

  const orders = calls.filter((a) => a[2] === "agent" && a[3] === "prompt" && a[5] !== "/clear");
  assert.equal(orders.length, 1, "one batch, one prompt -- the coalescing this row is about");
  assert.equal(orders[0][4], "worker-capture",
    "routed to the widest roster label, which is the one `targetLabelBytes` charged for");
  const argv = Buffer.byteLength(String(orders[0][5]), "utf8");
  assert.ok(argv <= HANDOFF_BATCH_BYTES,
    `THE ASSERTION: ${argv} bytes are handed to execFileSync, inside the ${HANDOFF_BATCH_BYTES}-byte `
    + "budget -- with the roster dropped from the call this renders past it");
  assert.ok(argv < PROMPT_ARG_MAX, `and under the kernel's ${PROMPT_ARG_MAX}`);
  assert.ok(argv > HANDOFF_BATCH_BYTES / 2,
    "and it carries a real batch rather than fitting by being nearly empty");
  assert.ok(out.ids.length > 1 && out.ids.length < queued.length,
    `${out.ids.length} of ${queued.length} carried: a batch, and a remainder still queued`);
});

test("WHAT DID NOT FIT STAYS QUEUED -- a bound must never be a drop", () => {
  const now = 10 * 60 * 60 * 1000;
  const big = backlogOf("product-manager", 40, now).map((h) => ({ ...h, prompt: "x".repeat(4_000) }));
  const { run } = recorder();
  const dropped: string[][] = [];
  const out = deliverHandoffs(big, agents({ "product-manager": "idle" }), ROSTER,
    { run, now, queuePath: "/q", drop: ((_p: string, ids: string[]) => dropped.push(ids)) as never });

  assert.equal(out.ids.length, 15);
  assert.deepEqual(dropped, [out.ids], "only what the accepted batch carried is retired");
  const left = big.filter((h) => !new Set(out.ids).has(h.id));
  assert.equal(left.length, 25, "and the remainder is still there for the next tick");
  assert.deepEqual(handoffBacklog(left, now).map((b) => b.waiting), [25],
    "where the backlog report will name it -- the wait is made visible, never overridden");
});

test("FIFO: the oldest order is in the batch, whatever it costs", () => {
  const now = 10 * 60 * 60 * 1000;
  const huge = { id: "handoff/ceo/huge", session: "ceo", prompt: "y".repeat(HANDOFF_BATCH_BYTES * 2),
    queuedAt: now - 9 * 3_600_000 };
  const small = { id: "handoff/ceo/small", session: "ceo", prompt: "later", queuedAt: now - 60_000 };
  const { take, held } = fitBatch([small, huge], HANDOFF_BATCH_BYTES);
  assert.deepEqual(take.map((h) => h.id), [huge.id], "the oldest is taken even though it alone overflows");
  assert.deepEqual(held.map((h) => h.id), [small.id]);
});

test("each target gets its OWN delivery, and a busy one blocks only its own", () => {
  const { run } = recorder();
  const now = 10 * 60 * 60 * 1000;
  const out = deliverHandoffs([...backlogOf("product-manager", 3, now), ...backlogOf("reviewer-2", 2, now)],
    agents({ "product-manager": "working", "reviewer-2": "idle" }), ROSTER, { run, now });

  assert.deepEqual([...out.busied], ["reviewer-2"]);
  assert.equal(out.ids.length, 2, "the reviewer's two orders landed");
  assert.deepEqual(out.refused, ['handoff/product-manager/batch-of-3: "product-manager" is working'],
    "ONE refusal for the stalled inbox, not three -- and it names how many it was carrying");
});

test("a refused BATCH retires nothing at all, not even part of it", () => {
  const { run, calls } = recorder();
  const now = 10 * 60 * 60 * 1000;
  const dropped: string[][] = [];
  const out = deliverHandoffs(backlogOf("product-manager", 20, now),
    agents({ "product-manager": "working" }), ROSTER,
    { run, now, queuePath: "/q", drop: ((_p: string, ids: string[]) => dropped.push(ids)) as never });

  assert.deepEqual(out.ids, []);
  assert.deepEqual(dropped.flat(), [], "NOTHING was removed from the queue");
  assert.deepEqual(calls, [], "and the busy session was not typed at -- the refusal is load-bearing");
});

test("AN ORDER JUST DELIVERED IS NOT ANNOUNCED AS 'still not delivered'", () => {
  const { run } = recorder();
  const now = 10 * 60 * 60 * 1000;
  const queued = backlogOf("product-manager", 30, now);
  const out = deliverHandoffs(queued, agents({ "product-manager": "idle" }), ROSTER, { run, now });

  const pretendNothingLanded = staleReport(queued, [], now);
  assert.ok(pretendNothingLanded.length > 0, "these orders ARE stale by age");
  assert.match(String(pretendNothingLanded[0]), /STALE QUEUED ORDER handoff\/product-manager\/.* still not delivered/);

  assert.equal(out.ids.length, 30, "the delivery carried all of them");
  assert.deepEqual(staleReport(queued, out.ids, now), [],
    "and none is announced as waiting, because none is");
});

test("stale lines survive for what the delivery did NOT carry", () => {
  const now = 10 * 60 * 60 * 1000;
  const queued = backlogOf("product-manager", 30, now);
  const carried = queued.slice(0, 10).map((h) => h.id);
  const lines = staleReport(queued, carried, now).join("");
  assert.doesNotMatch(lines, new RegExp(queued[0].id.replace("/", "\\/")), "carried: not announced");
  assert.match(lines, new RegExp(queued[15].id.replace(/\//g, "\\/")), "left behind: still announced");
});

const WAKE_ENTRY = fileURLToPath(new URL("../wake.ts", import.meta.url));
/** The tick invokes `herdr` as a command, so the stub has to be runnable. */
const STUB_MODE = 0o755;

/**
 * herdr answering with one session in `status`, or refusing outright when `status` is null.
 * @param status the state herdr reports for the one session, or null to refuse outright
 */
const herdrStub = (status: string | null) => (status === null
  ? "#!/bin/sh\nexit 1\n"
  : "#!/bin/sh\ncase \"$*\" in\n  *'workspace list') printf '%s' "
    + `'{"result":{"workspaces":[{"label":"product-manager","agent_status":"${status}"}]}}'`
    + " ;;\n  *) : ;;\nesac\n");

/**
 * One real tick: the queue on disk, the gate's orders on stdin, and herdr stubbed on PATH.
 * @param given the tick's inputs
 * @param given.queued the handoffs written to the queue file before the tick
 * @param given.stdin the gate's orders, one JSON line each
 * @param given.herdr the status herdr reports for the one session, or null when herdr cannot answer
 */
function runTick({ queued, stdin = "", herdr = "working" as string | null }:
  { queued: { id: string; session: string; prompt: string; queuedAt: number }[];
    stdin?: string; herdr?: string | null }) {
  const dir = mkdtempSync(join(tmpdir(), "wake-tick-"));
  try {
    const ledger = join(dir, "wake-ledger");
    const stub = join(dir, "herdr");
    writeFileSync(stub, herdrStub(herdr));
    chmodSync(stub, STUB_MODE);
    writeFileSync(handoffQueuePath(ledger), queued.map((h) => JSON.stringify(h)).join("\n") + "\n");
    return spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${ledger}`], {
      input: stdin, encoding: "utf8",
      env: { ...process.env, HOME: dir, ATOMAUT_HOST: hostFileWithoutStateDir(), PATH: `${dir}:${process.env.PATH ?? ""}`, [SETTLE_TEST_CLOCK_ENV]: "0" },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("THE TICK PRINTS THE BACKLOG -- the entry point, not the two functions it calls", () => {
  const now = Date.now();
  const ages = [9.5, 8.5, 7.5];
  const queued = backlogOf("product-manager", ages.length, now)
    .map((h, i) => ({ ...h, queuedAt: now - ages[i] * 3_600_000 }));
  const ran = runTick({ queued });

  assert.match(ran.stderr, /QUEUE BACKLOG product-manager: 3 authored order\(s\) waiting/,
    "THE ASSERTION THE BLOCKER ASKED FOR: deleting the tick's own `backlogReport(handoffBacklog(...))` "
    + "call leaves this line unprinted, and this test red -- where every unit test above stays green");
  assert.match(ran.stderr, /oldest 9\.5h/, "with the age that made this row worth filing");
  assert.match(ran.stderr, /3 over 2h/);
  assert.match(ran.stderr, /BETWEEN TASKS/, "and the stalled-inbox warning, because all three are stale");
  assert.match(ran.stderr, /DEFERRED .*"product-manager" is working/,
    "and the tick really did run to its end: the stub says the target is mid-turn, so the batch is "
    + "deferred and stays queued -- the backlog is reported BEFORE that and regardless of it");
  assert.equal(ran.status, 0, "a seat mid-turn is waiting its turn (#3029), not an order with nowhere to go");
});

test("THE CONTROL: A REAL TICK OVER A QUIET QUEUE SAYS NOTHING ABOUT A BACKLOG", () => {
  const order = JSON.stringify({ session: "product-manager", causeKey: "row/1", prompt: "a row" });
  const ran = runTick({ queued: [], stdin: `${order}\n` });

  assert.doesNotMatch(ran.stderr, /QUEUE BACKLOG/, "nothing is waiting, so nothing is said");
  assert.match(ran.stderr, /DEFERRED row\/1/,
    "and the tick reached its delivery, so the silence above is a quiet queue rather than a tick that "
    + "stopped before the report");
});

test("A TICK THAT CANNOT REACH herdr STILL PRINTS THE BACKLOG -- the worst tick to be silent on", () => {
  const now = Date.now();
  const queued = backlogOf("product-manager", 2, now, 10).map((h) => ({ ...h, queuedAt: now - 3_600_000 }));
  const ran = runTick({ queued, herdr: null });

  assert.match(ran.stderr, /QUEUE BACKLOG product-manager: 2 authored order\(s\) waiting/);
  assert.match(ran.stderr, /CANNOT ASK: herdr did not answer/, "and the tick did take that exit");
  assert.equal(ran.status, 2, "CANNOT_ASK");
});

const REVIEW_REFUSED = { number: 2213, head: "a".repeat(40), reviewDecision: "CHANGES_REQUESTED", dispute: null };
/** A row whose PR is open and unanswered: `worker-judge`'s shape. */
const ROW_REVIEW_REFUSED = { number: 2155, declaresPaths: true, subIssues: 0,
  closingPr: { state: "OPEN" as const }, openPrNumber: 2213, openPrReview: REVIEW_REFUSED };
/** A row with files owed and no PR: `worker-tooling`'s shape. */
const ROW_IN_BUILD = { number: 1926, declaresPaths: true, subIssues: 0, closingPr: undefined };
/** A held row that blocks nothing: proposed, and its PR is not refused. */
const ROW_FINE = { number: 2000, declaresPaths: true, subIssues: 0, closingPr: { state: "MERGED" as const } };

const ALL_IDLE = agents({ "worker-capture": "idle", "worker-judge": "idle", "worker-tooling": "idle" });
/**
 * What B2 would refuse each engineer for, or null when it would not. The pool skips a refused engineer, because each such delivery spends a model turn to learn what needs no model.
 */
const VERDICTS: Record<string, string | null> = {
  "worker-capture": "holds #1926 in build", "worker-judge": "CHANGES_REQUESTED on #2213", "worker-tooling": null,
};

test("#2226 (1): an IDLE engineer that B2 refuses is not the pool's pick -- the Open-check, inverted", () => {
  const idle = agents({ "worker-judge": "idle" });
  assert.deepEqual(route("engineers", idle, ["worker-judge"]), { label: "worker-judge" },
    "unchanged when nobody says otherwise -- this is the row's Open-check reading");
  const got = route("engineers", idle, ["worker-judge"], () => "CHANGES_REQUESTED on #2213");
  assert.ok("refusal" in (got as object), `must not return ${JSON.stringify(got)}: B2 refuses it the instant it acts`);
});

test("#2226 (2): the row is still OFFERED to an eligible engineer -- a routing fix, not a queue cut", () => {
  const got = route("engineers", ALL_IDLE, ROSTER, (label) => VERDICTS[label]);
  assert.deepEqual(got, { label: "worker-tooling" },
    "the first two are refused and the THIRD is not, so the row goes there rather than nowhere");
  const second = route("engineers", agents({ "worker-capture": "idle", "worker-judge": "idle" }),
    ["worker-judge", "worker-capture"], (label) => (label === "worker-judge" ? "holds #1 in build" : null));
  assert.deepEqual(second, { label: "worker-capture" }, "roster order still decides among the eligible");
});

test("#2226 (3): a pool with NO eligible engineer says WHY each was skipped, both arms of B2", () => {
  const refusal = refusalText(route("engineers", ALL_IDLE, ROSTER, (label) => VERDICTS[label] ?? "holds #9 in build"));
  assert.match(refusal, /worker-capture=holds #1926 in build/);
  assert.match(refusal, /worker-judge=CHANGES_REQUESTED on #2213/);
  assert.doesNotMatch(refusal, /=idle/, "`worker-judge=idle` is the liveness reading this row says was not the point");
  assert.match(refusal, /no engineer is idle and allowed to claim/);
});

test("#2226 (3): a busy engineer still reads as its liveness, and is never asked about eligibility", () => {
  const asked: string[] = [];
  const refusal = refusalText(route("engineers",
    agents({ "worker-capture": "working", "worker-judge": "idle", "worker-tooling": "blocked" }), ROSTER,
    (label) => { asked.push(label); return "CHANGES_REQUESTED on #2213"; }));
  assert.deepEqual(asked, ["worker-judge"], "a lookup costs API calls, which a session that cannot be woken never earns");
  assert.match(refusal, /worker-capture=working, worker-judge=CHANGES_REQUESTED on #2213, worker-tooling=blocked/);
});

test("#2226: NAMED-session orders are untouched -- eligibility is a POOL question", () => {
  const got = route("worker-judge", agents({ "worker-judge": "idle" }), ROSTER, () => "refused");
  assert.deepEqual(got, { label: "worker-judge" }, "an order addressed to one session already chose it");
});

test("#2226: `b2Verdict` names each arm from the SHIPPED decider, and is null where B2 is not", () => {
  assert.equal(b2Verdict([ROW_IN_BUILD]), "holds #1926 in build");
  assert.equal(b2Verdict([ROW_REVIEW_REFUSED]), "CHANGES_REQUESTED on #2213");
  assert.equal(b2Verdict([ROW_FINE]), null, "positive control: a session holding a delivered row may claim");
  assert.equal(b2Verdict([]), null, "and one holding nothing");
  assert.equal(b2Verdict([{ ...ROW_REVIEW_REFUSED, openPrReview: { ...REVIEW_REFUSED, reviewDecision: "APPROVED" } }]),
    null, "a review that is not a refusal blocks nothing");
});

test("#2226 (4): a lookup that CANNOT ASK does not refuse -- pinned in both directions", () => {
  const warned: string[] = [];
  const cannotAsk = engineerEligibility({ lookup: () => null, warn: (line) => warned.push(line) });
  assert.equal(cannotAsk("worker-judge"), null, "B2 fails open: an outage must not stop engineers being woken");
  assert.match(warned.join(""), /could not read the rows "worker-judge" holds/, "and the quiet offer is SAID");
  assert.deepEqual(route("engineers", agents({ "worker-judge": "idle" }), ["worker-judge"], cannotAsk),
    { label: "worker-judge" });
  const refusing = engineerEligibility({ lookup: () => [ROW_IN_BUILD], warn: () => {} });
  assert.equal(refusing("worker-judge"), "holds #1926 in build");
});

test("#2226: eligibility is read ONCE per session per tick, and for the session asked", () => {
  const calls: string[] = [];
  const reader = engineerEligibility({ lookup: (label: string) => { calls.push(label); return [ROW_FINE]; } });
  for (let i = 0; i < 3; i += 1) reader("worker-judge");
  reader("worker-tooling");
  assert.deepEqual(calls, ["worker-judge", "worker-tooling"], "a tick with 29 orders is not 29 lookups");
});

test("#2226: `deliver` skips the refused engineer, wakes the eligible one, and names the skip when none", () => {
  const herdr = recordingHerdr();
  const got = deliver([ROW_ORDER], ALL_IDLE, ROSTER, { run: herdr.run, ineligibleReason: (label) => VERDICTS[label] });
  assert.deepEqual(got.sent, ["worker-tooling <- engineers/ready-row-unclaimed/2131"]);
  assert.equal(herdr.said("agent prompt").length, 2, "one /clear and one order, both to the ELIGIBLE session");
  assert.ok(herdr.said("agent prompt").every((line) => line.includes("worker-tooling")), "never to a refused one");

  const none = recordingHerdr();
  const idle = agents({ "worker-capture": "idle", "worker-judge": "idle", "worker-tooling": "idle" });
  const refused = deliver([ROW_ORDER], idle, ROSTER,
    { run: none.run, ineligibleReason: () => "CHANGES_REQUESTED on #2213", claimable: () => "held" });
  assert.deepEqual(none.said("agent prompt"), [], "no order reaches a session that will refuse it");
  assert.match(refused.refused[0], /CHANGES_REQUESTED on #2213/, "and the undelivered line says why, not silence");
  assert.deepEqual(refused.sent, []);
});

test("#2226 (5): a POOL delivery records its RECIPIENT; a named one records nothing extra", () => {
  const recorded: [string, string | undefined][] = [];
  const herdr = recordingHerdr();
  deliver([ROW_ORDER, { ...ROW_ORDER, session: "orchestrator", causeKey: "orchestrator/x/1" }],
    agents({ "worker-judge": "idle", orchestrator: "idle" }), ROSTER,
    { run: herdr.run, record: (key, recipient) => recorded.push([key, recipient]) });
  assert.deepEqual(recorded, [["engineers/ready-row-unclaimed/2131", "worker-judge"], ["orchestrator/x/1", undefined]]);
});

test("#2226 (5): the recipient rides AFTER the key, so no reader counts it as a different cause", () => {
  const now = Date.now();
  const key = "engineers/ready-row-unclaimed/2155";
  assert.equal(ledgerLine(now, key, "worker-judge"), `${now}\t${key}\tworker-judge\n`);
  assert.equal(ledgerLine(now, key), `${now}\t${key}\n`, "the line older readers wrote is unchanged");
  assert.equal(ledgerKeyOf(`${key}\tworker-judge`), key);
  assert.equal(ledgerKeyOf(`${RESET}\t${key}`), `${RESET}\t${key}`, "a RESET marker keeps its own shape");
  const raw = [ledgerLine(now - 3000, key, "worker-judge"), ledgerLine(now - 2000, key, "worker-tooling"),
    ledgerLine(now - 1000, "other/key")].join("");
  assert.deepEqual([...readLedger("x", () => raw)].sort(), [key, "other/key"],
    "two recipients of ONE cause are one cause: the dedupe must not change");
  assert.equal(deliveryCounts("x", () => raw).get(key), 2, "and the breaker counts them together");
  const reset = raw + `${now}\t${RESET}\t${key}\n` + ledgerLine(now, key, "worker-judge");
  assert.equal(deliveryCounts("x", () => reset).get(key), 1, "a RESET still ends the run when lines carry recipients");
});

/**
 * Holds row #1926 in build for `worker-judge`, in the fake code host. Its Region names a path under `docs/`, which both repositories track, because `declaredRegionFiles` recognises only tracked files and a row declaring none is not in build.
 */
function holdsRowInBuild() {
  const world = forge();
  world.repo = REPO;
  world.rows.set(1926, fakeRow(world, 1926, { body: "## Region\n\n- docs/messaging.md\n", labels: ["in-progress", "session:worker-judge"] }));
  return world;
}

/**
 * The fake code host the escalation and the drop ask (A11-160, step 9): the rows of `numbers`, open and bare. The label and the comment are written to the world, and the run a caller hands is not consulted, so a test says nothing of GitHub's own answers.
 * @param numbers the row numbers to create, each open and bare
 */
function forge(...numbers: number[]): FakeRowsWorld {
  const host = createFakeCodeHost();
  for (const number of numbers) host.rowsWorld.rows.set(number, fakeRow(host.rowsWorld, number));
  substituteCodeHost(host);
  return host.rowsWorld;
}

test("#2226: `deliver` handed the DEFAULT eligibility refuses the engineer that holds a row in build, says why, and records nothing", () => {
  holdsRowInBuild();
  const herdr = recordingHerdr();
  const recorded: string[] = [];
  const got = deliver([{ ...ROW_ORDER, session: "engineers" }], agents({ "worker-judge": "idle" }), ["worker-judge"],
    { run: herdr.run, record: (key) => recorded.push(key), ineligibleReason: engineerEligibility({ warn: () => {} }), claimable: () => "held" });
  assert.match(got.refused.join("\n"), /engineers\/ready-row-unclaimed\/2131: no engineer is idle and allowed to claim \(worker-judge=holds #1926 in build\)/,
    `the refusal must carry B2's verdict; got ${JSON.stringify(got.refused)}`);
  assert.deepEqual(got.sent, []);
  assert.deepEqual(herdr.said("agent prompt"), [], "no order reaches a session that will refuse it");
  assert.deepEqual(recorded, [], "and nothing was recorded as delivered, so the next tick re-offers it");
});

test("#2226: the same default eligibility OFFERS the order to an engineer that holds nothing", () => {
  forge();
  const herdr = recordingHerdr();
  const got = deliver([{ ...ROW_ORDER, session: "engineers" }], agents({ "worker-judge": "idle" }), ["worker-judge"],
    { run: herdr.run, ineligibleReason: engineerEligibility({ warn: () => {} }) });
  assert.deepEqual(got.sent, ["worker-judge <- engineers/ready-row-unclaimed/2131"], "positive control: the verdict above is the held row's, not a refusal of everything");
});

/** A cycle line that FAILED: the drain lifts itself on it (#2324), so a tick given this offers a standing engineer. */
const FAILED_CYCLE = `${JSON.stringify({ role: "worker-4", row: 2131, at: 1, clean: false, why: "fixture" })}\n`;

const SESSIONS_JSON = ".agent-org/roles/sessions.json";

/**
 * Runs one tick as a process over a queue of one row order. The drain only applies where the roster marks a role `drain`, which the real file does not, so `drainedRoster` runs a copy that does; without it a ledger line is unneeded, and with it a failed cycle is the drain's own release, not a bypass of it. The `gh` stub cannot answer, so the tick's rows are unreadable, as the wiring cases below expect.
 * @param given the tick's options
 * @param given.cycles the cycle ledger text to write, or null for none
 * @param given.drainedRoster whether to run a copy whose roster marks the engineer drained
 */
function runPoolTick({ cycles = FAILED_CYCLE as string | null, drainedRoster = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "wake-pool-"));
  try {
    const ledger = join(dir, "wake-ledger");
    if (cycles !== null) writeFileSync(sparePathsFrom(ledger).cycles, cycles);
    const { entry, env: copyEnv } = drainedRoster ? copyWakeWithDrainedRoster(join(dir, "checkout")) : { entry: WAKE_ENTRY, env: {} };
    writeFileSync(join(dir, "herdr"), herdrStub("idle").replace("product-manager", "worker-judge"));
    writeFileSync(join(dir, "gh"), "#!/bin/sh\nexit 1\n");
    chmodSync(join(dir, "herdr"), STUB_MODE);
    chmodSync(join(dir, "gh"), STUB_MODE);
    const order = JSON.stringify({ ...ROW_ORDER, session: "engineers" });
    const ran = spawnSync(process.execPath, [entry, `--ledger=${ledger}`, "--roster=worker-judge"], {
      input: `${order}\n`, encoding: "utf8",
      env: { ...process.env, ATOMAUT_HOST: hostFileWithoutStateDir(), ...copyEnv, HOME: dir, PATH: `${dir}:${process.env.PATH ?? ""}`, [SETTLE_TEST_CLOCK_ENV]: "0" },
    });
    let written = "";
    try { written = readFileSync(ledger, "utf8"); } catch { written = ""; }
    return { ran, written };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Copies `wake.ts` and its local-import closure under `copyRoot`, with a `sessions.json` that marks `worker-judge` drained. The real file marks nobody, and `wake.ts` reads the roster from the project checkout with no seam, so the drain's wiring can only be driven as a process against a copy whose project is the copy. Returns the copied entry and the environment that points it at the copy.
 * @param copyRoot the directory the copy is written under
 */
function copyWakeWithDrainedRoster(copyRoot: string): { entry: string; env: Record<string, string> } {
  const copy = copyToolAndProject(WAKE_ENTRY, importClosure(WAKE_ENTRY), copyRoot);
  const sessions = JSON.parse(readFileSync(join(HOME_CHECKOUT, SESSIONS_JSON), "utf8")) as { live: Record<string, unknown>[] };
  const standing = ["worker-capture", "worker-judge", "worker-tooling"]
    .map((name) => ({ name, role: "engineer", drain: true, brief: ".agent-org/roles/engineer.md" }));
  sessions.live.splice(sessions.live.findIndex((e) => e.family !== undefined), 0, ...standing);
  mkdirSync(join(copyRoot, dirname(SESSIONS_JSON)), { recursive: true });
  writeFileSync(join(copyRoot, SESSIONS_JSON), JSON.stringify(sessions));
  return copy;
}

test("#2226 (4): THE TICK with a `gh` that cannot answer still offers the order", () => {
  const { ran, written } = runPoolTick();
  assert.match(ran.stderr, /could not read the rows "worker-judge" holds/);
  assert.match(ran.stdout, /WOKE worker-judge <- engineers\/ready-row-unclaimed\/2131/,
    "fail OPEN: an API outage must not stop the engineers being woken");
  assert.match(written, /^\d+\tengineers\/ready-row-unclaimed\/2131\tworker-judge\n$/,
    "and the ledger line NAMES THE RECIPIENT, which the causeKey alone never could");
});

test("#2324: THE TICK with the drain in force (no ledger line) refuses a standing engineer, and says it is drained", () => {
  const { ran, written } = runPoolTick({ cycles: null, drainedRoster: true });
  assert.match(ran.stderr, /UNDELIVERED engineers\/ready-row-unclaimed\/2131: no engineer is idle and allowed to claim \(worker-judge=drained \(#2324\)\)/,
    `main must hand the router the drain; got ${ran.stderr}`);
  assert.equal(ran.status, 1);
  assert.equal(written, "", "the row stays offered");
});

const HOST_DIR = fileURLToPath(new URL("../../host/", import.meta.url));
const namesTheClock = (text: string) => text.includes(SETTLE_TEST_CLOCK_ENV);

test("#3769 (1): the settle waits what it always did unless a test clock is set -- and the clock can only SHORTEN it", () => {
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, {}), CLEAR_SETTLE_MS, "no variable: the real five seconds");
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: "0" }), 0);
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: "250" }), 250);
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: "60000" }), CLEAR_SETTLE_MS, "a stray large value never slows the tick");
  for (const typo of ["", "fast", "-1", "1.5", "5s", " 0"]) {
    assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: typo }), CLEAR_SETTLE_MS, `"${typo}" is ignored, so a typo waits the real time`);
  }
});

test("#3769 (2): in a PROCESS, the clock reaches the real blocking sleep: `clearContext` with no injected sleep returns at once", () => {
  const wake = fileURLToPath(new URL("../wake/fyi-queue.ts", import.meta.url));
  const probe = `import(${JSON.stringify(wake)}).then(({ clearContext, CLEAR_SETTLE_MS }) => {`
    + " const at = Date.now(); const refused = clearContext(() => '', 'probe');"
    + " console.log(JSON.stringify({ refused, ms: Date.now() - at, real: CLEAR_SETTLE_MS })); });";
  const ran = spawnSync(process.execPath, ["-e", probe], { encoding: "utf8", env: { ...process.env, [SETTLE_TEST_CLOCK_ENV]: "0" } });
  const { refused, ms, real } = JSON.parse(ran.stdout);
  assert.equal(refused, null, `the command landed; got ${ran.stderr}`);
  assert.ok(ms < real / 2, `with the clock at 0 the settle took ${ms} ms against a real ${real}`);
});

test("#3769 (3): nothing under the host's unit files sets the test clock (the positive control is the scan itself)", () => {
  const files = readdirSync(HOST_DIR, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
  assert.ok(files.some((name) => name === "work-tick.service.in"), `the scan must reach the tick's unit; it read ${files.join(", ")}`);
  assert.ok(namesTheClock(`Environment=${SETTLE_TEST_CLOCK_ENV}=0`), "the marker recognises a unit that DID set it");
  const offenders = files.filter((name) => namesTheClock(readFileSync(join(HOST_DIR, name), "utf8")));
  assert.deepEqual(offenders, [], "a unit that sets the test clock would make the production tick settle in no time");
});

const UNKNOWN_NOW = Date.parse("2026-10-15T08:00:00Z");
const UNKNOWN_PROMPT = "Sent to you by `ceo` (reply on the row):\n\nThe review of #1325 is still owed.";
type UnknownSeat = { label: string; status: string; };

/**
 * One tick of the drop, reading the queue the way the tick does, so a drop made on one tick is not there on the next. Its `post` is ignored: the fake code host writes the row comment itself (A11-160, step 9).
 * @param queuePath the handoff queue file the tick reads and drops from
 * @param agents the sessions herdr reports this tick
 * @param now the tick's clock, in milliseconds
 * @param given the tick's options
 * @param given.paused whether the account is paused by the limit
 */
function unknownTick(queuePath: string, agents: UnknownSeat[], now: number, { paused = false }: { paused?: boolean } = {}) {
  return dropUnknownHandoffs(readHandoffs(queuePath), { agents, roster: [], isLead: () => false, holder: () => null,
    post: () => "", queuePath, paused, now });
}

test("an order for a session the org does not know is dropped at the bound, with one line naming it and a comment on the row it carried", () => {
  const dir = mkdtempSync(join(tmpdir(), "unknown-handoff-"));
  try {
    const queuePath = join(dir, HANDOFF_QUEUE_FILE);
    const order = queueHandoff(queuePath, { session: "worker-agent-org-1325", prompt: UNKNOWN_PROMPT, now: UNKNOWN_NOW });
    const world = forge(1325);
    const first = unknownTick(queuePath, [], UNKNOWN_NOW);
    assert.deepEqual(first.kept.map((h) => h.id), [order.id], "the first tick that sees the session unknown starts its clock and keeps the order");
    assert.deepEqual(first.lines, []);
    const inside = unknownTick(queuePath, [], UNKNOWN_NOW + UNKNOWN_SESSION_MS - 1);
    assert.deepEqual(inside.kept.map((h) => h.id), [order.id], "one millisecond inside the bound the order is still waiting");
    const atBound = unknownTick(queuePath, [], UNKNOWN_NOW + UNKNOWN_SESSION_MS);
    assert.deepEqual(atBound.kept, [], "at the bound the order leaves the queue");
    assert.equal(atBound.lines.length, 1, `one line for the drop; got ${JSON.stringify(atBound.lines)}`);
    const [line] = atBound.lines;
    assert.ok(line.startsWith(`DROPPED ${order.id}: "worker-agent-org-1325"`), line);
    assert.ok(line.includes("carrying #1325"), `the line names the row the order carried: ${line}`);
    assert.equal(line.trimEnd().includes("\n"), false, "the drop is ONE line");
    const told = world.rows.get(1325)?.comments ?? [];
    assert.equal(told.length, 1, "the row it carried is told once");
    assert.ok(told[0].body.includes(`Order ${order.id} was written for "worker-agent-org-1325"`), `and the comment says which order was dropped: ${told[0].body}`);
    const records = readFileSync(queuePath, "utf8").trim().split("\n").map((raw) => JSON.parse(raw));
    const record = records[records.length - 1];
    assert.equal(record.dropped, order.id, "the drop is a record, not a delivery");
    assert.equal(record.prompt, UNKNOWN_PROMPT, "the record carries the text, so the drop loses none");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an order for a WORKING session is not dropped, however long it waits, and neither is one whose account is paused", () => {
  const dir = mkdtempSync(join(tmpdir(), "unknown-handoff-"));
  try {
    const queuePath = join(dir, HANDOFF_QUEUE_FILE);
    const order = queueHandoff(queuePath, { session: "worker-agent-org-1325", prompt: UNKNOWN_PROMPT, now: UNKNOWN_NOW });
    const world = forge(1325);
    const working: UnknownSeat[] = [{ label: "worker-agent-org-1325", status: "working" }];
    unknownTick(queuePath, working, UNKNOWN_NOW);
    const busy = unknownTick(queuePath, working, UNKNOWN_NOW + 3 * UNKNOWN_SESSION_MS);
    assert.deepEqual(busy.kept.map((h) => h.id), [order.id], "a working session's order is kept, however long past the bound");
    assert.deepEqual(busy.lines, []);
    const late = UNKNOWN_NOW + 6 * UNKNOWN_SESSION_MS;
    unknownTick(queuePath, [], late);
    const paused = unknownTick(queuePath, [], late + UNKNOWN_SESSION_MS, { paused: true });
    assert.deepEqual(paused.kept.map((h) => h.id), [order.id], "an account paused by the limit keeps every order, even one unknown past the bound");
    assert.deepEqual(world.rows.get(1325)?.comments, [], "nothing is said on a row about an order that is kept");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a session that comes back starts the bound again: the clock is cleared while it is known", () => {
  const dir = mkdtempSync(join(tmpdir(), "unknown-handoff-"));
  try {
    const queuePath = join(dir, HANDOFF_QUEUE_FILE);
    const order = queueHandoff(queuePath, { session: "worker-agent-org-1325", prompt: UNKNOWN_PROMPT, now: UNKNOWN_NOW });
    const world = forge(1325);
    unknownTick(queuePath, [], UNKNOWN_NOW);
    unknownTick(queuePath, [{ label: "worker-agent-org-1325", status: "idle" }], UNKNOWN_NOW + UNKNOWN_SESSION_MS / 2);
    const again = unknownTick(queuePath, [], UNKNOWN_NOW + UNKNOWN_SESSION_MS);
    assert.deepEqual(again.kept.map((h) => h.id), [order.id], "unknown again at the old bound is a NEW clock, not a drop");
    assert.deepEqual(world.rows.get(1325)?.comments, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
