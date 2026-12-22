/**
 * Split out of `src/packaging/wake.test.ts` (part 3) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { WAKEABLE, blockedSessions } from "../wake/exit-and-limits.ts";
import { JUDGMENT_TTL_MS, deliveryCounts, RESET } from "../wake/seat-reset.ts";
import { readLedger, WAKE_TTL_MS, endedRuns } from "../wake/session-endings.ts";
import { MAX_DELIVERIES } from "../wake/fyi-delivery-and-limits.ts";
import { addressed, clearContext, CLEAR_SETTLE_MS } from "../wake/fyi-queue.ts";
import { CLEAR_TIMEOUT_MS } from "../wake/fyi-delivery-and-limits.ts";
import { stuckRowOf, escalateStuck } from "../wake/merge-queue-wait.ts";
import {
  handoffId, handoffQueuePath, ledgerPathFrom, readHandoffs, queueHandoff, HANDOFF_QUEUE_FILE,
} from "../wake/seat-reset.ts";
import { homeHostConfig } from "../host-config.ts";
import { forgetActivation } from "../plugins/active.ts";

import { HANDOFF, deliver, forge, ledgerOf, noSettle } from "./wake.test.support.ts";

afterEach(() => forgetActivation());

/**
 * THE CLEAR MUST SETTLE BEFORE THE ORDER IS SENT, and its absence broke the live org within minutes.
 * `agent prompt` SUBMITS text and returns; it does not wait for the agent to consume it. So the order was
 * typed into the same input the clear was still sitting in, and `ceo` received one concatenated line:
 *
 *     Unknown command: /clearYou are `ceo`, an org session in this repository...
 *
 * The clear refused as an unknown command AND the order was mangled into its argument: two turns spent,
 * no work done, which is the exact opposite of this function's purpose.
 */
test("the clear WAITS for the agent to settle, or it races the order that follows", () => {
  const calls: string[][] = [];
  clearContext((a: string[]) => { calls.push(a); return ""; }, "ceo", noSettle);
  // SUBMIT then WAIT, as two commands. `prompt --wait` requires an observed state CHANGE within 5000ms
  // and a `/clear` to an already-`done` agent changes nothing observable -- two of three live wakes came
  // back `agent_prompt_stalled`. `agent wait` matches a STATE, so an already-idle agent passes at once.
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
  // MEASURED on the live org: 0s produced `Unknown command: /clearYou are...`; 2s and 5s both produced
  // clean prompts. There is nothing to synchronise on -- `/clear` moves neither the agent's status nor
  // its `state_change_seq` (it sat at 6221 across one) -- so this is a delay and is named as one.
  //
  // EXACT, NOT A RANGE (#2546). The old pin allowed anything from 2s to 15s, which let a fast test lower the production
  // value and still pass. `sleep` is injectable now, so no test needs to touch the constant to be fast, and
  // `wake-clear-settle.test.ts` pins the same number beside the order of calls and the real-by-default control.
  assert.equal(CLEAR_SETTLE_MS, 5_000, "the value measured clean with margin on the live org; change it only with a new measurement");
});

/**
 * `orchestrator` was woken for `lane-backlog-unpromoted`, spent four shell commands establishing that
 * #1564 is a research row with no Acceptance waiting on a `ceo` ruling, and answered "staying put" --
 * correctly. The twenty-minute expiry would then have asked it again, and again, until the six-delivery
 * STUCK cap stopped it two hours later: six full model turns to reach one conclusion six times.
 */
test("a JUDGMENT cause outlives the action window -- its answer is durable while it is fresh", () => {
  const stale = `${Date.now() - WAKE_TTL_MS * 3}\torchestrator/lane-backlog-unpromoted/lane:orchestrator/1`;
  const judgment = new Set(["lane-backlog-unpromoted"]);
  assert.deepEqual([...readLedger("x", () => stale, Date.now(), judgment)],
    ["orchestrator/lane-backlog-unpromoted/lane:orchestrator/1"],
    "re-asking buys a model turn to reach a conclusion somebody already reached");
});

/**
 * THE OTHER HALF, AND IT COST A MORNING. Shipped as NEVER EXPIRES, this latched
 * `product-manager/ready-queue-empty/22` off at 08:52 and left six agents idle behind an empty Ready
 * queue for over four hours -- the very defect `ready-queue-empty` exists to catch. The key could not see
 * it: its discriminator is the BACKLOG depth, which barely moves, while the shelf it reports on drained,
 * refilled and drained again underneath it.
 *
 * So both directions are pinned here. A judgment cause that expires too fast restores #1699's six futile
 * turns; one that never expires restores this. Only the pair says the window is a window.
 */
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
  // The discriminator is the lane's row count: two rows is a different key, so it is not suppressed.
  assert.ok(!live.has("orchestrator/lane-backlog-unpromoted/lane:orchestrator/2"),
    "a lane that grew is a new question and must not inherit the old answer's silence");
});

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

/**
 * THE OTHER DIRECTION, and the one that matters more: a reset that fires while the cause is STILL being
 * emitted would restore the nagging `MAX_DELIVERIES` exists to stop. `endedRuns` may only name keys that
 * were emitted last tick and are absent now.
 */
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

  // while B4 blocks the row the gate emits nothing for it, so the run ends
  const store = { s: `${key}\n` };
  for (const ended of endedRuns([], "x",
    { read: (() => store.s) as never, write: ((_p: string, d: string) => { store.s = d; }) as never })) {
    ledger += `9000\t${RESET}\t${ended}\n`;
  }
  assert.equal(deliveryCounts("x", (() => ledger) as never).get(key), 0);

  // the blocking PR merges, the gate emits it again, and it is DELIVERED rather than reported STUCK
  const { sent, stuck } = deliver([order], agents, ["ceo"],
    { run: (() => "") as never, record: () => {}, counts: deliveryCounts("x", (() => ledger) as never) });
  assert.deepEqual(stuck, [], "this is the nine hours: it was reported STUCK instead of woken");
  assert.equal(sent.length, 1);
});

/**
 * THE ORDER THAT TOLD `product-manager` TO MESSAGE ITSELF. This line is appended to every order
 * regardless of recipient, so the wake that reached `product-manager` about #1717's refused verdict
 * ended "message `product-manager`" -- which the chairman read, reasonably, as the order having fired
 * twice. It had fired once; it just named a dead end.
 *
 * The routing rule already has the answer: `product-manager` is the first reader for rows, its own onward
 * route is `ceo`, and `ceo`'s is the chairman -- whom no session can message, so the line says so instead
 * of naming something unreachable.
 */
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

/**
 * THE WORKER THAT REMOVED ITSELF FROM THE POOL IN SILENCE. `WAKEABLE` is `idle`/`done`, so a session
 * herdr reports as `blocked` -- stopped mid-turn on a question nobody is going to answer -- is never
 * offered another cause. It writes nothing to any row, and to every check the org has it looks exactly
 * like an idle agent.
 *
 * Measured: `worker-capture` sat `blocked` on row #1335 behind an "How should I proceed?" menu, and the
 * only thing that found it was the chairman reading the terminal. The wake prompt already forbids asking
 * ("nobody is at this terminal to answer you"), so this does not try to prevent it -- an instruction
 * cannot stop a model reaching for a tool it has, and a session can meet a question genuinely worth
 * asking. What was missing is that asking made it disappear.
 *
 * `work-tick.ts` calls this BEFORE its quiet exit, because a blocked session is most invisible exactly
 * when the queue is quiet: `afterGate` returns `deliver: false` on QUIET and `wake` never runs at all.
 */
test("a session herdr calls `blocked` is named, so asking a human cannot be silent", () => {
  assert.deepEqual(blockedSessions([
    { label: "worker-capture", status: "blocked" },
    { label: "ceo", status: "idle" },
    { label: "worker-judge", status: "working" },
  ]), ["worker-capture"]);
});

/**
 * THE POSITIVE CONTROL. A predicate that named every session would make the tick shout on every quiet
 * minute, which is how a real signal becomes something people filter out -- the failure this whole file
 * is written against one level up.
 */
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

/**
 * ENDING A TURN WITH A QUESTION IS THE SAME AS STOPPING.
 *
 * `--disallowedTools AskUserQuestion` stopped a session raising a MENU and waiting. It did not stop a
 * session ending its turn with a question in prose, which has the same outcome: nobody reads the
 * terminal, so the work does not happen -- except this way it also looks like progress.
 *
 * MEASURED 2026-09-21: `product-manager` ended two consecutive turns this way. The second held a
 * COMPLETE, EVIDENCED ROW DRAFT -- two incidents, commit hashes, timestamps -- and asked permission to
 * file it, when filing is the first line of its own brief (`agent-practices.md`: "first reader for rows,
 * the queue and process ... filing and amendments"). The row did not get filed; the chairman filed it.
 *
 * The preamble already said "never stop and wait on a human", and that was satisfied LITERALLY: the
 * turn ended, nothing blocked. The instruction was about blocking; the failure was about the work.
 */
test("the preamble refuses a question as an ending, and says what to do instead", () => {
  const out = addressed({ prompt: "Do the thing." } as never, "product-manager");
  assert.match(out, /ENDING YOUR TURN WITH A QUESTION IS THE SAME AS STOPPING/);
  assert.match(out, /IF THE ACTION IS IN YOUR LANE, TAKE IT AND REPORT WHAT YOU DID/,
    "refusing the question is half an instruction -- it must name the alternative");
  assert.match(out, /answer:<session>/,
    "and for work that is genuinely not yours, route it rather than ask about it");
});

test("it names polling as the specific waste it is", () => {
  // The first of the two turns polled a PR for a verdict that `draft-awaiting-verdict` already has a
  // cause for -- a turn spent on a question the tick answers by itself.
  const out = addressed({ prompt: "Do the thing." } as never, "product-manager");
  assert.match(out, /polling a pull request for a verdict that has its own cause/);
  assert.match(out, /The gate will bring you back when something changes/,
    "a session must know that ending its turn is safe, or refusing to ask just becomes refusing to stop");
});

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
  // `chairman` and `ready-queue` are subjects, not rows. Labelling the wrong row would be worse than
  // labelling none, so it says so and moves on.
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
  // A breaker whose alarm silently fails is the exact shape being fixed.
  const world = forge(9);
  world.failures.set("addLabelToRow", new Error("HTTP 403: forbidden"));
  const out: string[] = [];
  const labelled = escalateStuck(["x/y/row-9: delivered 6 times"], undefined, (line: string) => out.push(line));
  assert.match(out.join(""), /COULD NOT ESCALATE #9: HTTP 403/);
  assert.deepEqual(labelled, [], "a row that could not be labelled is not reported as escalated");
  assert.deepEqual(world.rows.get(9)?.labels, []);
});

test("an authored order's identity is its TARGET and its TEXT, and nothing else", () => {
  // Not a causeKey: there is no GitHub state to derive one from. Two calls that would send the same
  // words to the same session are the same order -- which is what makes an author's second, hopeful
  // attempt collapse into the first instead of clearing the reviewer twice.
  assert.equal(handoffId("reviewer", "Draft #1963"), handoffId("reviewer", "Draft #1963"));
  assert.notEqual(handoffId("reviewer", "Draft #1963"), handoffId("reviewer", "Draft #1965"));
  assert.notEqual(handoffId("reviewer", "Draft #1963"), handoffId("reviewer-2", "Draft #1963"));
  assert.match(handoffId("reviewer", "x"), /^handoff\/reviewer\/[0-9a-f]{8}$/,
    "and it names the target in the clear, so a queue is readable by eye");
});

test("the queue sits beside the ledger, under the SAME --ledger both halves are given", () => {
  // The author's command and the tick have to agree on one path or the order is written where nothing
  // looks. One definition, used by `prompt-session.ts`, `wake.ts` and `work-tick.ts`.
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
  // The age that matters is how long the order has been waiting, not when a hopeful second call
  // restated it. A later `queuedAt` winning would reset the staleness clock on every retry.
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
  // `parseOrders`' rule, for its reason: a SKIPPED order is the defect this queue exists to remove, and
  // an order this script cannot read is still an order somebody is waiting on. The throw reaches
  // `work-tick`, which prints it -- loud within one tick beats quietly one prompt short.
  assert.throws(() => readHandoffs("q", (() => '{"session":"reviewer"}') as never),
    /missing id\/session\/prompt/);
});
