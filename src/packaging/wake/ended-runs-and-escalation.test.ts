// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { WAKEABLE, blockedSessions } from "../../wake/exit-and-limits.ts";
import { deliveryCounts, RESET } from "../../wake/seat-reset.ts";
import { endedRuns } from "../../wake/session-endings.ts";
import { MAX_DELIVERIES } from "../../wake/fyi-delivery-and-limits.ts";
import { addressed } from "../../wake/fyi-queue.ts";
import { stuckRowOf, escalateStuck } from "../../wake/merge-queue-wait.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { deliver, forge } from "./stand-ins-fixture.ts";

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
  const missing = (() => { const error = new Error("nope") as NodeJS.ErrnoException; error.code = "ENOENT"; throw error; }) as never;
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
  const endedAll = endedRuns([], "x",
    { read: (() => store.s) as never, write: ((_p: string, d: string) => { store.s = d; }) as never });
  for (const ended of endedAll) {
    ledger += `9000\t${RESET}\t${ended}\n`;
  }
  assert.equal(deliveryCounts("x", (() => ledger) as never).get(key), 0);

  const { sent, stuck } = deliver([order], { agents, roster: ["ceo"] }, { run: (() => "") as never, record: () => {}, counts: deliveryCounts("x", (() => ledger) as never) });
  assert.deepEqual(stuck, [], "this is the nine hours: it was reported STUCK instead of woken");
  assert.equal(sent.length, 1);
});

function assertEscalationNamesOther(order: Parameters<typeof addressed>[0], label: string) {
  const text = addressed(order, label);
  const named = text.match(/message `([^`]+)`/)?.[1];
  assert.notEqual(named, label, `${label} is told to message itself, which is a dead end`);
}

test("the escalation line names someone OTHER than the recipient, for every session", () => {
  const order = { session: "x", cause: "c", subject: "s", discriminator: "d",
    prompt: "do the thing", causeKey: "k" };
  for (const label of ["product-manager", "ceo", "worker-judge", "orchestrator", "reviewer"]) {
    assertEscalationNamesOther(order, label);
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
  const labelled = escalateStuck(["ceo/lane-backlog-unpromoted/row-1234: delivered 6 times"], undefined, { log: (line: string) => { out.push(line); } });
  assert.deepEqual(labelled, [1234]);
  assert.deepEqual(world.rows.get(1234)?.labels, ["answer:ceo"], "the stuck cause's row, and only it, carries the label");
  assert.deepEqual(world.rows.get(1235)?.labels, [], "another row is left alone");
  assert.match(out.join(""), /ESCALATED #1234/);
});

test("a causeKey naming no row is reported, never guessed at", () => {
  const world = forge(0, 1234);
  const out: string[] = [];
  const labelled = escalateStuck(["ceo/chairman-blocked/0: delivered 6 times"], undefined, { log: (line: string) => { out.push(line); } });
  assert.deepEqual(labelled, []);
  assert.match(out.join(""), /names no row/);
  assert.deepEqual(world.rows.values().map((row) => row.labels).toArray(), [[], []], "no row of the tracker was labelled");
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
  const labelled = escalateStuck(["x/y/row-9: delivered 6 times"], undefined, { log: (line: string) => { out.push(line); } });
  assert.match(out.join(""), /COULD NOT ESCALATE #9: HTTP 403/);
  assert.deepEqual(labelled, [], "a row that could not be labelled is not reported as escalated");
  assert.deepEqual(world.rows.get(9)?.labels, []);
});
