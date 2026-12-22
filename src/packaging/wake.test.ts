// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner,
// `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every
// herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file,
// whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the
// escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
/**
 * `packages/agent-org/src/wake.ts` -- #912's remaining half: work-gate says there is work, this says who
 * takes it.
 *
 * DRIVEN THROUGH INJECTED SEAMS, never a running org. Every export here takes its `run` or its reader as a
 * parameter, so these tests answer "given these agent states and these orders, who gets woken and what is
 * refused" -- which is this module's whole question. Standing up herdr to ask it would test herdr.
 *
 * WITH ONE DELIBERATE EXCEPTION, AT THE FOOT OF THIS FILE: three tests spawn `wake.ts` as a process with
 * a stub `herdr` on `PATH`. They exist because a seam is exactly what a DELETED CALL goes around -- a
 * reviewer removed the tick's only `backlogReport(handoffBacklog(...))` call and every test above stayed
 * green. Nothing there starts an agent either; the stub answers one question with one literal.
 *
 * The cases that matter are the REFUSALS. A wake that fires is visible immediately; a wake that silently
 * does not is the 2026-09-08 shape the lead-orchestrator brief records, where "every session went idle at
 * 20:52Z and nothing woke anyone for ten" hours.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { route, WAKEABLE, EXIT } from "../wake/exit-and-limits.ts";
import { undelivered, parseOrders } from "../wake/seat-reset.ts";
import { readLedger } from "../wake/session-endings.ts";
import { readAgents } from "../herdr-agents.ts";
import { HOME_CHECKOUT } from "../project-config.ts";
import { isLiveSession } from "../arm-pr.ts";
import { afterGate, GATE, EXIT as TICK_EXIT } from "../work-tick.ts";
import { spawnInvocation } from "../wake/pull-request-spawn-orders.ts";
import { addressed, CLEAR_SETTLE_MS } from "../wake/fyi-queue.ts";
import { CLEAR_TIMEOUT_MS } from "../wake/fyi-delivery-and-limits.ts";
import { spawnableRole, isPilotOrder, rosterFrom } from "../wake/pull-request-spawn-orders.ts";
import { SPAWN_CAUSES } from "../wake/exit-and-limits.ts";
import { AUTOCOMPACT_WINDOW_TOKENS, PER_ROW_DISALLOWED_TOOLS, WORKER_SETTINGS_PATH }
  from "../worker-profile.ts";
import { hostConfigPath } from "../host-config.ts";
import { forgetActivation } from "../plugins/active.ts";
import {
  NOBODY, REAL_ROSTER, ROSTER, ROW_ORDER, SKIP_FIXTURE, agents, deliver, recordingHerdr,
  refusalText, spawned,
} from "./wake.test.support.ts";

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

/**
 * The engineer pool. `work-gate` addresses engineers collectively because whether a row is YOURS is
 * `row-claim.ts`'s question; this only picks someone free to go and ask it.
 */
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

/**
 * THE LEDGER IS WHY THE GATE CAN TICK EVERY TWO MINUTES. `causeKey` is derived by `work-gate` from GitHub
 * state alone, so the same unreviewed PR at the same head yields the same key on every tick.
 */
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
  // The line format is `<epochMs>\t<causeKey>` since wakes started expiring. Blank and whitespace-only
  // lines are still skipped; what changed is that a line with no timestamp is unknown-age, not a key.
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
  // The prompt herdr receives is the ADDRESSED one -- the order's text plus who the session is. Asserting
  // the raw `order.prompt` here is what this test did until 2026-09-17, and it passed while the agent on
  // the other end had no idea what to put in `--session=`.
  // TWO calls now: the context is cleared, then the order is delivered. A session on its 500th turn
  // costs ~24x one on its 10th for identical output, so the clear pays for itself in one turn.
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
  // This `run` refuses everything, so the /clear is refused too and reports first. The refusal that
  // matters here is the PROMPT's -- found by name rather than by index, or adding a step ahead of it
  // silently changes what this asserts.
  assert.ok(refused.some((r: string) => /k1: herdr refused the prompt to "reviewer" \(agent_blocked/.test(r)),
    `expected a prompt refusal, got ${JSON.stringify(refused)}`);
});

/**
 * The bug this test exists for: two orders for the pool in one tick both routed to the same idle engineer,
 * because the first wake had not changed the roster the second one read.
 */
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

// --- work-tick: the gate's exit code decides whether the orders mean anything (#912) ---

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

/**
 * PARTIAL is the one worth pinning: one lane answered, the other did not. The orders that exist are real,
 * and holding them back because a different queue was unreachable is the quiet-org error inverted.
 */
test("work-tick: PARTIAL still delivers the real orders, and says which lane went unread", () => {
  const got = afterGate(GATE.PARTIAL);
  assert.equal(got.deliver, true);
  assert.match(String(got.why), /one lane could not be read/);
});

/**
 * agent-org#1414: a gate whose only unread lanes were SKIPPED BY DESIGN exits PACED, and the tick must not call that "could not be read" -- 663 ticks
 * of it were offered as a fault that never clears. A refused lane keeps PARTIAL and its wording, so the two lines are never one.
 */
test("work-tick: a PACED gate still delivers, says no lane could not be read; a PARTIAL one still says it", () => {
  const paced = afterGate(GATE.PACED);
  assert.equal(paced.deliver, true, "the orders the gate printed are real");
  assert.match(String(paced.why), /skipped by pacing, none refused/);
  assert.doesNotMatch(String(paced.why), /could not be read/);
  assert.notEqual(GATE.PACED, GATE.PARTIAL, "two codes, or the split is lost before the tick sees it");
  // the other direction: the refused form is unchanged
  assert.match(String(afterGate(GATE.PARTIAL).why), /one lane could not be read/);
  assert.doesNotMatch(String(afterGate(GATE.PARTIAL).why), /skipped by pacing/);
});

test("work-tick: an exit code nobody documented is treated as CANNOT_ASK, never as quiet", () => {
  for (const code of [7, 129, -1]) {
    assert.equal(afterGate(code).deliver, false, `exit ${code} must not deliver`);
    assert.equal(afterGate(code).exit, TICK_EXIT.CANNOT_ASK);
  }
});

// --- spawnInvocation: a fresh worker per cause, at the tier that cause deserves ---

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

// --- #1952: THE CALLER. `spawnInvocation` was tested and had NO PRODUCTION CALLER ---
//
// Measured at `f34e5d817` while `ceo` ruled #1950: `grep -F spawnInvocation packages` outside the tests
// returned ONE line, its own `export function`. Everything above this comment tested a command string
// nothing ever ran. So these tests are driven through `deliver` -- the production entry -- and NOT through
// `spawnWorker` alone: a seam is exactly what a DELETED CALL goes around, which is the lesson this file's
// own header records about `backlogReport`.

test("#1952 ACCEPTANCE: deliver STARTS a process when no engineer exists, and the order reaches it", () => {
  const herdr = recordingHerdr();
  const recorded: string[] = [];
  const got = deliver([ROW_ORDER], NOBODY, ROSTER, { run: herdr.run, record: (k) => recorded.push(k) });

  assert.deepEqual(herdr.said("workspace create"),
    [`--session org workspace create --label worker-capture --no-focus --env GH_CONFIG_DIR=/home/agent/workers/gh --env ATOMAUT_HOST=${hostConfigPath()}`],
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
  // #2505: the roster `route` walks is EMPTY (the standing three are retired), so the first absent role no longer
  // decides the name -- the row does, and `worker-2131` is a member of the spare family `sessions.json` declares.
  const herdr = recordingHerdr();
  deliver([ROW_ORDER], NOBODY, [], { run: herdr.run });
  const name = herdr.said("agent start")[0].split(" ")[4];
  assert.equal(name, "worker-2131", "named for the row, never a pick");
  // THE CLAIMABILITY PROPERTY, against the file that decides it. `arm-pr`'s `isLiveSession` reads this file's `live`
  // names AND its family, and refuses a `session:` label outside them, and B2 caps one row in build per NAME -- so a
  // process called `eng-2131` would start fine and be unable to claim, label or comment on anything.
  assert.ok(isLiveSession(name), `the started name must be a live address; ${name} is not`);
  assert.ok(!isLiveSession("eng-2131"), "the positive control: an address off the roster and off the family is refused");
  assert.ok(!isLiveSession("worker-capture"), "and a retired standing name is refused too (#2505)");
});

test("#1952: a session that is FREE is still prompted, never replaced by a fresh process", () => {
  const herdr = recordingHerdr();
  const free = agents({ "worker-capture": "working", "worker-judge": "idle", "worker-tooling": "working" });
  const got = deliver([ROW_ORDER], free, ROSTER, { run: herdr.run });
  // Positive control for this emptiness: the ACCEPTANCE test above, which starts one from the same order.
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
    // #2403: the held address is skipped and the FAMILY supplies the next -- the address is never reused, and
    // the pool no longer ends at the three, so what is refused here is a process under a held label. #2469: the
    // family's address is the ROW's (`worker-2131`), not the lowest free counter.
    assert.deepEqual(spawnableRole(ROW_ORDER, held, ROSTER), { role: "worker-2131" });
    const herdr = recordingHerdr();
    assert.deepEqual(deliver([ROW_ORDER], held, ROSTER, { run: herdr.run }).sent,
      ["worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
    assert.deepEqual(herdr.said("workspace create").filter((line) => /--label worker-(capture|judge|tooling) /.test(line)), [],
      `a ${status} role's label is not reused`);
  }
  // The one state that IS lent, so the three refusals above are not vacuous.
  assert.deepEqual(spawnableRole(ROW_ORDER, NOBODY, ROSTER), { role: "worker-capture" });
});

test("#2279 / #2505: the roster is sessions.json's engineer addresses -- NONE since the standing three retired -- and the spares are one FAMILY", { skip: SKIP_FIXTURE }, () => {
  assert.deepEqual(REAL_ROSTER, [],
    "#2505: the three standing engineers are retired, so no address is listed and every engineer is a spare");
  const live = (JSON.parse(readFileSync(
    join(HOME_CHECKOUT, ".agent-org/roles/sessions.json"), "utf8",
  )) as { live: { name: string; role: string; brief: string | null; spare?: boolean;
    family?: { prefix: string; from: number } }[] }).live;
  const families = live.filter((s) => s.family !== undefined);
  assert.equal(families.length, 1, "#2403: ONE entry says `worker-<n>` for n from 4 is a spare engineer role");
  // #2406: was `null` ("an address, not a briefed session"). A spare is still an address with no standing session,
  // but every engineer address is briefed by the ONE shared file, and `addressed()` tells it to read it.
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

// --- addressed: the woken session is told WHO IT IS, and that nobody is at the terminal (2026-09-17) ---

// --- #1433/#1435: a wake that did not stick must be asked again (2026-09-18) ---

// --- the largest saving: a standing session's context only grows (2026-09-18) ---

// --- #1564: a question already answered must not be asked again (2026-09-18) ---

// --- the delivery cap resets when the CAUSE stops, not when the clock moves (2026-09-18) ---

// --- a blocked session says so, because nothing else will (2026-09-19) ---

afterEach(() => forgetActivation());

// HANDOFFS -- THE AUTHORED ORDERS `prompt-session.ts` COULD NOT DELIVER (#1966).
//
// `deliver` above has handled a busy target since #912: the order is simply not recorded, and the next
// tick offers it again. `prompt-session.ts` had no equivalent -- it printed `NOT PROMPTED` and exited,
// and that was the end of the order. Measured 2026-09-22 on draft #1963: three refusals in 4m37s, no
// trace on the row, the PR, the ledger or any log.
//
// The half tested here is the delivery: what the queue holds, when it is dropped, and -- the case the
// whole thing turns on -- that an order NOT delivered is still there afterwards.

// A QUEUE THAT NEVER DRAINS TO A SESSION THAT IS NEVER IDLE (#2102).
//
// #1966 replaced "NOT PROMPTED, and that was the end of the order" with a queue, which was right. What
// it did not decide is what happens when the drain condition never becomes true.
//
// MEASURED 2026-09-23 by replaying the live handoff queue -- `handoffQueuePath(ledgerPathFrom([]))`, and
// it is named that way rather than spelled out because `control-plane-checkout-is-one-fact.test.ts`
// classifies every directory a tracked file names under a home root, and this one is not its business --
// 59 orders pending, 57 of them for `product-manager` and every other session's queue empty, oldest
// 9.7h, 31 over two hours. Among them `ceo`'s own RULING on #2094, a STOP-THE-LINE, two MAIN IS RED
// reports and an ORG-WIDE report -- the ruling reached its target only because `ceo` sent it again by a
// path outside this mechanism. Nothing the tick printed said any of it.
//
// TWO DEFECTS, AND THE SECOND IS WHY THE FIRST WAS SURVIVABLE FOR TEN HOURS. The backlog was invisible;
// and `deliver` marks a session `working` the moment it accepts a prompt, so a per-order loop reached
// exactly ONE of the 57 per tick and refused the other 56 -- one order every two minutes against an
// inbox filling faster than that.

// THE TICK ITSELF, RUN AS A PROCESS.
//
// THE REVIEW BLOCKER THIS CLOSES (#2125 at `43f5e65e`): every assertion above drives `handoffBacklog`
// and `backlogReport` directly, and the reviewer deleted the ONE call that joins them to the tick --
// `wake.ts`'s `for (const line of backlogReport(handoffBacklog(handoffs)))` -- and watched all 114
// tests stay green. Two functions that work and are never called is precisely the shape of the defect
// #2102 is about: a fact the org could have printed and did not.
//
// SO THE SUBJECT HERE IS THE ENTRY POINT, not an export of it. `herdr` is a stub on PATH rather than a
// seam, because the seam is what the deleted line went around -- a test that injects one cannot fail
// for the deletion. This file's own header says these tests never stand up a running org, and that
// still holds: nothing here starts an agent, and the stub answers one question with one literal.

// #2226: THE ENGINEER POOL PICKS ON ELIGIBILITY AS WELL AS LIVENESS.
//
// Five `ready-row-unclaimed` deliveries went to two sessions `row-claim` then refused (B2), each a model
// turn spent to learn what `inBuildReason` answers with no model at all. The fixtures are the two refused
// populations by their real numbers: `worker-judge`'s #2213 (CHANGES_REQUESTED) and `worker-tooling`'s
// #1926 (a row in build).

// --- THE WIRING, AS A PROCESS: `main` hands `deliver` the drain and the precheck ---

// --- #3769: THE SPAWNED TICK SETTLES ON A TEST CLOCK, AND NOTHING IN PRODUCTION SETS IT ---

