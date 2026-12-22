/**
 * Split out of `src/packaging/wake.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JUDGMENT_TTL_MS, deliveryCounts } from "../wake/seat-reset.ts";
import { readLedger, WAKE_TTL_MS } from "../wake/session-endings.ts";
import { MAX_DELIVERIES } from "../wake/fyi-delivery-and-limits.ts";
import { addressed, clearContext } from "../wake/fyi-queue.ts";
import { RUN_IDLE_RESET_MS } from "../wake/seat-reset.ts";
import {
  MAX_SPAWNS_PER_TICK, engineerRoles, rosterFrom,
} from "../wake/pull-request-spawn-orders.ts";
import { hostConfigPath } from "../host-config.ts";
import { forgetActivation } from "../plugins/active.ts";

import {
  GAPS_IN_A_TRIPPED_RUN, NOBODY, REAL_ROSTER, ROSTER, ROW_ORDER, SPARES, STANDING, agents,
  deliver, noSettle, recordingHerdr, runOfDeliveries,
} from "./wake.test.support.ts";

afterEach(() => forgetActivation());

test("#2279: the roster FOLLOWS THE FILE it is given -- names, order and role filter all come from it", () => {
  // The two tests above read the REAL file, whose engineers are today's five, so a hardcoded array of those five
  // passes them (reviewer's mutation at e4ecd910). A fixture whose engineers differ from today's, in a different
  // order and interleaved with non-engineers, can only be answered by reading the path.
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
    [`--session org workspace create --label worker-2131 --no-focus --env GH_CONFIG_DIR=/home/agent/workers/gh --env ATOMAUT_HOST=${hostConfigPath()}`]);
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
  // Was #2279's POSITIVE CONTROL for the ceiling: the same order and roster with the five spares all holding a
  // process was REFUSED, and the text named the list as the ceiling. The chairman ruled on 2026-09-24 that the
  // pool has none, so the same fixture now allocates the next number and the refusal text is gone.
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

/**
 * THE LEDGER RECORDED "I SENT A PROMPT", NOT "THE WORK GOT DONE". Every wake was one-shot and permanent,
 * so an agent that failed, stalled or simply did not claim left the row stranded for ever. Measured
 * 2026-09-18: rows #1433 and #1435 Ready and unclaimed, no open PRs, all eight sessions idle, the gate
 * emitting both orders correctly, and the tick exiting QUIET because both keys were in the ledger from
 * the night before.
 */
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
  // CONTIGUOUS DELIVERIES STILL ALL COUNT, however old. The original fixture here put a 3.3-hour gap
  // between its second and third entries, which `RUN_IDLE_RESET_MS` now correctly reads as a NEW RUN --
  // so the gaps are inside the window and the assertion tests what it meant to: age does not forgive a
  // delivery, silence does.
  const ancient = Date.now() - 10 * WAKE_TTL_MS;
  const raw = [`${ancient}\tk`, `${ancient + 1000}\tk`, `${ancient + 2000}\tk`].join("\n");
  assert.equal(deliveryCounts("x", () => raw).get("k"), 3,
    "reading only the live window would report 1 for a cause on its fortieth attempt");
});

/**
 * A QUIET SPELL ENDS A RUN, BECAUSE `endedRuns` CANNOT END ONE FOR A STANDING ROW.
 *
 * A run ends when a cause STOPS BEING EMITTED. That worked while `lane-backlog-unpromoted` was keyed on
 * a COUNT (`.../ceo/3`): any row entering or leaving the lane changed the key and reset the counter as a
 * side effect. #1799 was right that the count key re-litigated a judgment whenever an unrelated row
 * moved, and 2026-09-20's fix re-keyed it per row -- but THE CHURN THAT WAS REMOVED WAS ALSO THE THING
 * KEEPING THE COUNTER FRESH.
 *
 * MEASURED 2026-09-21: `ceo/lane-backlog-unpromoted/row-1234` -- 6 deliveries, ZERO resets, capped and
 * permanently unreachable, while the old count-keyed entries in the SAME ledger carry RESETs throughout.
 * One fix created the other's failure, in the same file, one day apart. `ceo` had two live questions it
 * could no longer be asked and every session read idle.
 */
test("a gap longer than RUN_IDLE_RESET_MS starts the count again", () => {
  const first = Date.now() - 5 * RUN_IDLE_RESET_MS;
  const raw = [`${first}\tk`, `${first + 1000}\tk`,
    `${first + 1000 + RUN_IDLE_RESET_MS + 1}\tk`].join("\n");
  assert.equal(deliveryCounts("x", () => raw).get("k"), 1,
    "nobody was told for over two hours -- that is a new run, not the third attempt of an old one");
});

test("the idle reset measures DELIVERY silence, not cause silence", () => {
  // Deliberately longer than `JUDGMENT_TTL_MS`, so it can only fire after the cause has had a full
  // chance to be re-offered and was not. A shorter window would forgive an ignored cause every two
  // hours and the breaker would never trip at all.
  assert.ok(RUN_IDLE_RESET_MS > JUDGMENT_TTL_MS,
    "shorter than the judgment TTL and the cap could never be reached by a judgment cause; EQUAL to it "
    + "and a gap of exactly one TTL both re-offers the cause and fails to reset (#2227)");
  assert.ok(RUN_IDLE_RESET_MS >= 6 * WAKE_TTL_MS,
    "and it must exceed a full run of wake-TTL deliveries, or a stuck cause resets mid-run");
});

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
  // The shipped timer is `OnUnitActiveSec=2min`, so a real gap is the TTL plus a tick's worth of drift.
  // Before #2227 every one of these gaps was a NEW RUN and a standing cause never escalated.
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

/**
 * #2685: A CAUSE `work-gate.ts` MARKED `outageNow` IS AT THE CAP FOR A REASON IT SHARES WITH EVERY OTHER
 * ONE MARKED THE SAME WAY THIS RUN -- so it is named in `outaged`, not `stuck`, and never reaches
 * `finishTick`'s call into `escalateStuck`, which would otherwise label its row `answer:ceo` on its own,
 * as if the cause were stuck for a reason unique to it.
 */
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

/**
 * Measured on the live org within ONE session: turn 1 read 37k, turn 548 read 895k. Every turn re-reads
 * the whole accumulated conversation, so turn 548 paid 24x turn 1 for the same few hundred output
 * tokens. Across the org that day: 786M input against 782k output, and 7% of a weekly allowance for a
 * day in which very little shipped. `/clear` on worker-capture took it 690k -> 37k.
 */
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
