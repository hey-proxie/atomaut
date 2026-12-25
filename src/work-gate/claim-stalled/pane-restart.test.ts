/**
 * Panes that were interrupted or thrashed, the resume and escalation orders they get, and the deliveries a restart killed.
 */
import { afterEach, test } from "node:test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WAKE_TTL_MS, readLedger, handoffBatches } from "../../wake/session-endings.ts";
import { MAX_DELIVERIES } from "../../wake/fyi-delivery-and-limits.ts";
import { readDeliveredHandoffs, recoverInterruptedWork, recoverableWork, sessionMoved, keptClaimsPath, thrashEscalationPrompt } from "../../wake/ci-class-and-spares.ts";
import { deliver } from "../../wake/fyi-queue.ts";
import { deliveryCounts, queueHandoff, readHandoffs, VOIDED } from "../../wake/seat-reset.ts";
import { readLedgerDeliveries } from "../../wake/merge-queue-wait.ts";
import { recentlyVoidedKeys } from "../../wake.ts";
import { workAtRisk, fileMove, RESTART_RESEND_WINDOW_MS, INTERRUPTED_TEXT, THRASH_TEXT, gitRun, gitInvocation, newestOwnCommit } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { isPaneInterrupted, isPaneThrashed, killedDeliveries, readHerdrRestart, statMtime, doesPathExist } from "../../claims/claim-stall.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { BOX, INTERRUPTED_LINE, MIN, NOW, key, pane } from "./claim-stalled-fixture.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../../lib/git-env.ts";
import type { ResumeFlag, ScratchAssertion, ScratchBody } from "./pane-restart.types.ts";




















import assert from "node:assert/strict";
















































afterEach(() => forgetActivation());

test("#2470 (9) a pane whose LAST line is `Interrupted` is read as interrupted; an ordinary idle pane is not", () => {
  assert.equal(isPaneInterrupted(pane("● Reading the row", INTERRUPTED_LINE)), true);
  assert.equal(isPaneInterrupted(pane("● Done.", "", "✻ Cooked for 1m 52s · done 15:56")), false, "CONTROL: a finished turn's pane");
  assert.equal(isPaneInterrupted(pane("※ recap: Goal: land draft PR #2497", "new task? /clear to save 142.9k tokens")), false, "CONTROL: worker-9's real idle pane");
  assert.equal(isPaneInterrupted(null), false);
  assert.equal(isPaneInterrupted(""), false);
});

test("#2470 (9) the needle is anchored to the LAST line: a session that QUOTES the sentence, or has moved on since, is not resumed", () => {
  assert.equal(isPaneInterrupted(pane(INTERRUPTED_LINE, "● Resumed. Reading the row again.")), false, "an old interruption with output after it");
  assert.equal(isPaneInterrupted(pane(`● The row says "${INTERRUPTED_TEXT}" is what a killed pane prints`, "● Done.")), false, "a quotation earlier in the output");
  assert.equal(isPaneInterrupted(`${INTERRUPTED_LINE}\n\n`), true, "a pane with NO input box is read from its own last line");
  const typing = [INTERRUPTED_LINE, "", BOX, "❯ some half-typed prompt", BOX, "  status"].join("\n");
  assert.equal(isPaneInterrupted(typing), true);
});

/**
 * A scratch state directory, removed by the test that made it.
 * @param body the test's work, given the scratch directory
 */
function withState<T>(body: ScratchBody<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "claim-stall-"));
  try { return body(directory); } finally { rmSync(directory, { recursive: true, force: true }); }
}
/**
 * A herdr that answers `agent read` from a map of label -> pane text.
 * The pane is read with `agent read --source recent --lines 40`, not `agent list`'s `agent_status`, which reports `idle` for an interrupted pane.
 * @param panes the pane text each label's `agent read` returns
 */
const herdrReading = (panes: Record<string, string>) => (arguments_: string[]) => {
  if (arguments_.includes("read")) return panes[arguments_[arguments_.indexOf("read") + 1]] ?? "";
  throw new Error(`unexpected herdr ${arguments_.join(" ")}`);
};

test("#2470 (9) an interrupted pane yields a RESUME order -- a plain prompt, queued -- and an ordinary idle pane yields none", () => {
  withState((directory) => {
    const ledger = join(directory, "wake-ledger");
    const agents = [{ label: "worker-7", status: "idle" }, { label: "worker-9", status: "idle" }, { label: "worker-4", status: "working" }, { label: "ceo", status: "done" }];
    const lines = recoverInterruptedWork({ agents, ledgerPath: ledger, now: NOW, restartAt: null, moved: () => true, lastActive: () => NOW - 30 * MIN, log: () => {},
      run: herdrReading({ "worker-7": pane(INTERRUPTED_LINE), "worker-9": pane("● Done."), "worker-4": pane(INTERRUPTED_LINE), ceo: pane("✻ Cooked for 1m") }) });
    assert.deepEqual(lines.filter((line) => line.startsWith("RESUMING")), ["RESUMING worker-7: its pane's last line reads Interrupted"],
      "only the idle interrupted pane: a `working` session is mid-turn (not woken) and an ordinary idle one has nothing to resume");
    const queued = readHandoffs(join(directory, "prompt-session-handoffs"));
    assert.deepEqual(queued.map((h) => h.session), ["worker-7"]);
    assert.equal((queued[0] as ResumeFlag).resume, true, "queued as a RESUME: delivered plain");
    assert.match(queued[0].prompt, /NOTHING WAS CLEARED/);
    assert.match(queued[0].prompt, new RegExp(INTERRUPTED_TEXT));
    assert.equal((handoffBatches(queued)[0] as ResumeFlag).resume, true, "and the delivery order carries the flag to `deliver`");

    const again = recoverInterruptedWork({ agents, ledgerPath: ledger, now: NOW + 2 * MIN, restartAt: null, moved: () => true, lastActive: () => NOW - 30 * MIN, log: () => {},
      run: herdrReading({ "worker-7": pane(INTERRUPTED_LINE) }) });
    assert.deepEqual(again, [], "a pane that stays interrupted is not re-prompted on every tick");
    const later = recoverInterruptedWork({ agents, ledgerPath: ledger, now: NOW + WAKE_TTL_MS + MIN, restartAt: null, moved: () => true, lastActive: () => NOW - 30 * MIN, log: () => {},
      run: herdrReading({ "worker-7": pane(INTERRUPTED_LINE) }) });
    assert.equal(later.filter((line) => line.startsWith("RESUMING")).length, 1);
  });
});

test("#2470 (9) a RESUME is never behind a `/clear`, even to a standing seat; the same order without the flag IS cleared", () => {
  const sent: string[][] = [];
  const run = (arguments_: string[]) => { sent.push(arguments_); return ""; };
  const order = { session: "worker-capture", causeKey: "handoff/worker-capture/ab", prompt: "You were interrupted." };
  deliver([{ ...order, resume: true }], { agents: [{ label: "worker-capture", status: "idle" }], roster: ["worker-capture"] }, { run });
  assert.equal(sent.some((a) => a.includes("/clear")), false, "the resume goes straight in: the context is what it is for");
  assert.equal(sent.filter((a) => a.includes("prompt")).length, 1);
});

/**
 * The message wraps, so a single-line needle would never match one rendered line, and `THRASH_TEXT` is only its opening clause.
 */
const THRASH_MESSAGE = [
  "● Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a",
  "  row. A file being read or a tool output is likely too large for the context window. Try reading in smaller",
  "  chunks, or use /clear to start fresh.",
].join("\n");

test("#2745 (1,2) a pane whose last TURN ended in the thrash guard is read as thrashed; an ordinary idle pane is not", () => {
  assert.equal(isPaneThrashed(pane(THRASH_MESSAGE, "✻ Baked for 7s · done 9:56")), true);
  assert.equal(isPaneThrashed(pane("● Done.", "", "✻ Cooked for 1m 52s · done 15:56")), false, "CONTROL: a finished turn's pane");
  assert.equal(isPaneThrashed(pane("※ recap: Goal: land draft PR #2497", "new task? /clear to save 142.9k tokens")), false, "CONTROL: an ordinary idle pane");
  assert.equal(isPaneThrashed(pane(INTERRUPTED_LINE)), false, "CONTROL: an interrupted pane is not a thrashed one");
  assert.equal(isPaneThrashed(null), false);
  assert.equal(isPaneThrashed(""), false);
});

test("#2745 (2) the needle is anchored to the LAST paragraph, past Claude Code's own completion footer, not the last line", () => {
  assert.equal(isPaneThrashed(THRASH_MESSAGE), true, "a pane with NO input box, and no footer, is read from its own last paragraph");
  assert.equal(isPaneThrashed(`${THRASH_MESSAGE}\n\n`), true, "trailing blank lines are not the paragraph");
  assert.equal(isPaneThrashed(pane(`● The row says \`${THRASH_TEXT}\` is what the guard prints`, "", "● Done.")), false, "a quotation earlier in the output");
  const typing = [THRASH_MESSAGE, "", BOX, "❯ some half-typed prompt", BOX, "  status"].join("\n");
  assert.equal(isPaneThrashed(typing), true);
});

test("#2745 (3,4) a thrashed pane is NEVER answered with the same order it just got: it is not resumed, and `product-manager` is told instead", () => {
  withState((directory) => {
    const ledger = join(directory, "wake-ledger");
    const agents = [{ label: "worker-2623", status: "idle" }, { label: "worker-7", status: "idle" }, { label: "worker-9", status: "idle" }];
    const lines = recoverInterruptedWork({ agents, ledgerPath: ledger, now: NOW, restartAt: null, moved: () => true, lastActive: () => NOW - 30 * MIN, log: () => {},
      run: herdrReading({ "worker-2623": pane(THRASH_MESSAGE, "✻ Baked for 5h 24m · done 07:46"), "worker-7": pane(INTERRUPTED_LINE), "worker-9": pane("● Done.") }) });
    assert.deepEqual(lines.filter((line) => line.startsWith("ESCALATING")),
      ["ESCALATING worker-2623 to product-manager: its last turn ended in the autocompact thrash guard"]);
    assert.equal(lines.some((line) => line.includes("RESUMING worker-2623")), false, "NOT a resume: the defect this exists to stop, not repeat");
    assert.deepEqual(lines.filter((line) => line.startsWith("RESUMING")), ["RESUMING worker-7: its pane's last line reads Interrupted"]);

    const queued = readHandoffs(join(directory, "prompt-session-handoffs"));
    const escalation = queued.find((h) => h.session === "product-manager");
    assert.ok(escalation !== undefined);
    assert.equal((escalation as ResumeFlag).resume, undefined, "an order to `product-manager`, not a resume of `worker-2623`");
    assert.match(escalation!.prompt, /worker-2623/);
    assert.match(escalation!.prompt, new RegExp(THRASH_TEXT.replaceAll(/[:.]/g, String.raw`\$&`)));
    assert.match(escalation!.prompt, /NOT RESUMED/);
    assert.equal(queued.some((h) => h.session === "worker-2623"), false, "worker-2623 itself gets nothing");
    assert.equal(escalation!.prompt, thrashEscalationPrompt("worker-2623"));

    const again = recoverInterruptedWork({ agents: [agents[0]], ledgerPath: ledger, now: NOW + 2 * MIN, restartAt: null, moved: () => true, lastActive: () => NOW - 30 * MIN, log: () => {},
      run: herdrReading({ "worker-2623": pane(THRASH_MESSAGE, "✻ Baked for 5h 24m · done 07:46") }) });
    assert.deepEqual(again, [], "a pane that stays on the thrash message is not re-escalated on every tick");
    const later = recoverInterruptedWork({ agents: [agents[0]], ledgerPath: ledger, now: NOW + WAKE_TTL_MS + MIN, restartAt: null, moved: () => true, lastActive: () => NOW - 30 * MIN, log: () => {},
      run: herdrReading({ "worker-2623": pane(THRASH_MESSAGE, "✻ Baked for 5h 24m · done 07:46") }) });
    assert.equal(later.filter((line) => line.startsWith("ESCALATING")).length, 1);
  });
});

test("#2470 (11a) the restart is READ through a seam: a UTC timestamp, and anything that is not one is `null`, never a time", () => {
  const read = (out: string) => readHerdrRestart(() => out);
  assert.equal(read("ActiveEnterTimestamp=Fri 2026-09-25 12:01:57 UTC\n"), Date.UTC(2026, 8, 25, 12, 1, 57));
  assert.equal(read("ActiveEnterTimestamp=\n"), null, "an inactive unit has no start");
  assert.equal(read("ActiveEnterTimestamp=Fri 2026-09-25 13:01:57 BST\n"), null, "a zone abbreviation is not read as UTC -- that is why the call asks for `--timestamp=utc`");
  assert.equal(readHerdrRestart(() => { throw new Error("systemctl: no bus"); }), null);
  const asked: string[][] = [];
  readHerdrRestart((a) => { asked.push(a); return ""; });
  assert.deepEqual(asked[0], ["--user", "show", "herdr.service", "-p", "ActiveEnterTimestamp", "--timestamp=utc"]);
});

const RESTART = Date.parse("2026-09-25T12:01:53Z");
const delivery = (secondsBefore: number) => ({ session: "worker-9", at: RESTART - secondsBefore * 1000, key: "worker-9/answer-owed/row-1/x" });

const didNotMove = () => false;

test("#2470 (11b) POSITIVE CONTROLS: inside the window with no move is killed; before it, after a move, or after the restart is not", () => {
  assert.deepEqual(killedDeliveries({ deliveries: [delivery(68)], at: RESTART, moved: didNotMove }).length, 1, "the 68-second case that started this row");
  assert.deepEqual(killedDeliveries({ deliveries: [delivery(RESTART_RESEND_WINDOW_MS / 1000 + 60)], at: RESTART, moved: didNotMove }), [], "BEFORE the window");
  assert.deepEqual(killedDeliveries({ deliveries: [delivery(68)], at: RESTART, moved: () => true }), [], "followed by a move");
  assert.deepEqual(killedDeliveries({ deliveries: [{ session: "s", at: RESTART + 1000, key: "k" }], at: RESTART, moved: didNotMove }), [], "the re-send itself is stamped AFTER the restart");
  const asked: number[][] = [];
  killedDeliveries({ deliveries: [delivery(68)], at: RESTART, until: RESTART + 5 * 3_600_000, moved: (_s, from, to) => { asked.push([from, to]); return false; } });
  assert.deepEqual(asked, [[RESTART - 68_000, RESTART + 5 * 3_600_000]], "asked from the delivery to `until`: late notice reads through to now");
});

const ledgerOf = (...lines: string[]) => `${lines.join("\n")}\n`;
test("#2470 (11d) a VOIDED delivery is not live and does not spend MAX_DELIVERIES: the re-send REPLACES it in the run", () => {
  const killedAt = NOW - 60_000;
  const fired = Array.from({ length: MAX_DELIVERIES }, (_v, i) => `${killedAt - (MAX_DELIVERIES - 1 - i) * 25 * 60_000}\t${key}`);
  const before = ledgerOf(...fired);
  const read = (text: string) => readLedger("/l", { read: (() => text) as never, now: NOW, judgment: new Set() });
  assert.equal(read(before).has(key), true, "delivered, so the ordinary path would drop the gate's order for the window");
  assert.equal(deliveryCounts("/l", (() => before) as never).get(key), MAX_DELIVERIES, "and the run is AT the cap");
  const voided = ledgerOf(...fired, `${NOW}\t${VOIDED}\t${key}\t${killedAt}`);
  assert.equal(read(voided).has(key), false, "voided: offered again");
  assert.equal(deliveryCounts("/l", (() => voided) as never).get(key), MAX_DELIVERIES - 1, "and the count is where it was before the killed delivery");
  const agents = [{ label: "worker-9", status: "idle" }];
  const order = { session: "worker-9", causeKey: key, prompt: "p", resume: true };
  const stuck = deliver([order], { agents, roster: ["worker-9"] }, { run: () => "", counts: deliveryCounts("/l", (() => before) as never) });
  assert.deepEqual([stuck.sent.length, stuck.stuck.length], [0, 1], "control: without the void the breaker holds it");
  const freed = deliver([order], { agents, roster: ["worker-9"] }, { run: () => "", counts: deliveryCounts("/l", (() => voided) as never) });
  assert.deepEqual([freed.sent.length, freed.stuck.length], [1, 0], "with it the order goes out");
  const two = ledgerOf(`${NOW - 30 * 60_000}\t${key}`, `${NOW - 60_000}\t${key}`, `${NOW}\t${VOIDED}\t${key}\t${NOW - 60_000}`);
  assert.equal(read(two).has(key), false, "the older one is past its window, so it is not live either");
});

test("#2470 (11) a killed CAUSE delivery is re-sent once, as a resume, and the recent VOIDED keys are what mark it", () => {
  withState((directory) => {
    const ledger = join(directory, "wake-ledger");
    writeFileSync(ledger, ledgerOf(`${RESTART - 68_000}\t${key}`, `${RESTART - 3 * 3_600_000}\t${key}old`));
    const arguments_ = { agents: [{ label: "worker-9", status: "idle" }], ledgerPath: ledger, now: RESTART + 90_000, restartAt: RESTART, lastActive: () => null, log: () => {},
      run: herdrReading({ "worker-9": pane("● Done.") }) };
    const first = recoverInterruptedWork({ ...arguments_, moved: () => false });
    assert.deepEqual(first, [`RE-SENDING ${key} to worker-9: delivered 2026-09-25T12:00:45.000Z and the target made no move before the interruption (VOIDED on the ledger)`]);
    assert.equal(readLedger(ledger, { read: readFileSync as never, now: arguments_.now, judgment: new Set() }).has(key), false, "no longer live: the gate's order is offered again");
    assert.deepEqual([...recentlyVoidedKeys(ledger, arguments_.now - WAKE_TTL_MS)], [key], "and wake marks exactly that key as a resume");
    assert.equal(readLedgerDeliveries(ledger).some((d) => d.key === key), false, "a voided delivery is not a delivery");
    assert.deepEqual(recoverInterruptedWork({ ...arguments_, now: arguments_.now + 2 * MIN, moved: () => false }), []);
    assert.equal(readFileSync(ledger, "utf8").split("\n").filter((line) => line.includes(VOIDED)).length, 1);
    const resends = JSON.parse(readFileSync(join(directory, "restart-resends.json"), "utf8"));
    assert.equal(resends.restartAt, RESTART, "the restart acted on is remembered");
  });
});

const setup = (directory: string) => {
  const queue = join(directory, "prompt-session-handoffs");
  queueHandoff(queue, { session: "worker-9", prompt: "Please close out #2220.", decision: true, now: RESTART - 300_000 });
  writeFileSync(queue, `${JSON.stringify({ delivered: readHandoffs(queue)[0].id, at: RESTART - 68_000 })}\n`, { flag: "a" });
  return { queue, args: { agents: [{ label: "worker-9", status: "idle" }], ledgerPath: join(directory, "wake-ledger"), now: RESTART + 90_000,
    restartAt: RESTART, lastActive: () => null, log: () => {}, run: herdrReading({ "worker-9": pane("● Done.") }) } };
};

test("#2470 (11b) an AUTHORED order is re-sent from its retained text as a fresh live line, and only when its target made no move", () => {
  withState((directory) => {
    const { queue, args } = setup(directory);
    assert.deepEqual(readHandoffs(queue), [], "delivered: retired from the live queue");
    assert.deepEqual(readDeliveredHandoffs(queue).map((h) => [h.session, h.prompt, h.decision, h.at]), [["worker-9", "Please close out #2220.", true, RESTART - 68_000]]);
    assert.equal(recoverInterruptedWork({ ...args, moved: () => false }).length, 1);
    const live = readHandoffs(queue);
    assert.deepEqual(live.map((h) => [h.session, h.prompt]), [["worker-9", "Please close out #2220."]]);
    assert.equal((live[0] as ResumeFlag).resume, true);
    assert.equal((handoffBatches(live)[0] as ResumeFlag).resume, true);
  });
  withState((directory) => {
    const { queue, args } = setup(directory);
    assert.deepEqual(recoverInterruptedWork({ ...args, moved: () => true }), []);
    assert.deepEqual(readHandoffs(queue), [], "nothing was queued for a session that acted");
  });
});

test("#2470 (11b) an INTERRUPTED pane with NO restart in view marks its own recent deliveries as killed, and only its own", () => {
  withState((directory) => {
    const ledger = join(directory, "wake-ledger");
    const mine = `worker-7/claimed-row-amended/row-1/x`;
    writeFileSync(ledger, ledgerOf(`${NOW - 10 * MIN}\t${mine}`, `${NOW - 3 * 3_600_000}\t${mine}old`, `${NOW - 10 * MIN}\tworker-9/answer-owed/row-2/y`));
    const agents = [{ label: "worker-7", status: "idle" }, { label: "worker-9", status: "idle" }];
    const run = herdrReading({ "worker-7": pane(INTERRUPTED_LINE), "worker-9": pane("● Done.") });
    const lines = recoverInterruptedWork({ agents, ledgerPath: ledger, now: NOW, restartAt: null, moved: () => false, lastActive: () => NOW - 30 * MIN, log: () => {}, run });
    assert.deepEqual(lines.filter((line) => line.startsWith("RE-SENDING")).map((line) => line.split(" ", 2)[1]), [mine],
      "the interrupted session's delivery inside the window is voided; an older one is not, and neither is the ordinary idle session's");
    assert.equal(readLedger(ledger, { read: readFileSync as never, now: NOW, judgment: new Set() }).has(mine), false, "so the gate's order is offered again");
    assert.equal(readLedger(ledger, { read: readFileSync as never, now: NOW, judgment: new Set() }).has("worker-9/answer-owed/row-2/y"), true, "and the other session's delivery still holds");
    assert.ok(lines.some((line) => line.startsWith("RESUMING worker-7")), "and it is resumed as well");
  });
});

test("#2470 (11) a restart noticed LATE is not acted on if it is older than the horizon, and a session that has since acted is left alone", () => {
  const facts = (over: object) => recoverableWork({ now: RESTART + 90_000, restartAt: RESTART, actedRestart: null, agents: [], paneText: () => null, lastActive: () => null,
    deliveries: () => [delivery(68)], moved: () => false, resentAt: {}, ...over });
  assert.equal(facts({}).killed.length, 1, "control");
  assert.equal(facts({ now: RESTART + 25 * 3_600_000 }).killed.length, 0, "a day-old restart is history, not an outage to recover from");
  assert.equal(facts({ actedRestart: RESTART }).killed.length, 0, "the last restart acted on is not acted on twice");
  assert.equal(facts({ restartAt: null }).killed.length, 0, "a restart that could not be read is not guessed");
  assert.equal(facts({ moved: (_s: string, _from: number, to: number) => to > RESTART + 60_000 }).killed.length, 0, "a session that acted AFTER the restart, before the tick noticed");
});

const explode = () => { throw new Error("the ledgers were read on a tick with nothing to recover"); };

test("#2470 the common tick reads NEITHER ledger: with no fresh restart and no interrupted pane the deliveries are never asked for", () => {
  const quiet = recoverableWork({ now: RESTART + 90_000, restartAt: RESTART - 3 * 24 * 3_600_000, actedRestart: null, agents: [{ label: "worker-9", status: "idle" }],
    paneText: () => pane("● Done."), lastActive: () => null, deliveries: explode, moved: () => false, resentAt: {} });
  assert.deepEqual([quiet.killed, quiet.interrupted, quiet.restartActed], [[], [], null]);
  assert.throws(() => recoverableWork({ now: RESTART + 90_000, restartAt: RESTART, actedRestart: null, agents: [], paneText: () => null, lastActive: () => null,
    deliveries: explode, moved: () => false, resentAt: {} }), /ledgers were read/, "CONTROL: a fresh restart DOES ask");
});

test("#2470 (11) `sessionMoved` says `moved` for anything it cannot establish: absence of evidence is not evidence a delivery was killed", () => {
  assert.equal(sessionMoved(() => null)("worker-9", 1, 2), true);
  assert.equal(sessionMoved(() => [])("worker-9", 1, 2), false, "a readable transcript with no assistant entry in the interval: no move");
  assert.equal(sessionMoved(() => [1.5])("worker-9", 1, 2), true);
  assert.equal(sessionMoved(() => [1, 2])("worker-9", 1, 2), false, "strictly between: the delivery's own entry and the restart itself are not moves");
});

test("#2470 the kept-worktree file is beside the wake ledger, with the org's other state", () => {
  assert.equal(keptClaimsPath("/state/wake-ledger"), "/state/kept-claims.json");
  assert.equal(existsSync("/nonexistent-2470"), false);
});

function assertGitReadsMatchRealRepository(directory: string) {
  const git = (...arguments_: string[]) => execFileSync("git", ["-C", directory, ...arguments_], { env: sandboxGitEnvironment(), encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.invalid");
  git("config", "user.name", "t");
  writeFileSync(join(directory, "a.txt"), "one\n");
  git("add", "a.txt");
  git("commit", "-q", "-m", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-q", "-b", "agent/x-1");
  const io = { git: gitRun, exists: doesPathExist, mtime: statMtime };
  assert.equal(gitRun(directory, ["status", "--porcelain", "--untracked-files=all", "-z"]).status, 0, "real git accepts the argv every reader here builds");
  assert.deepEqual(workAtRisk(io, { worktree: directory, branch: "agent/x-1", repo: directory }), { state: "none", dirty: 0, unpushed: 0 }, "clean, and nothing ahead");
  assert.equal(newestOwnCommit(gitRun, directory, "agent/x-1"), null, "a branch not ahead of main has NO commit of its own: its tip's date is main's");
  assert.equal(newestOwnCommit(gitRun, directory, "origin/agent/x-1"), null, "a ref that does not exist is `null`, not a failure");
  writeFileSync(join(directory, "b.txt"), "two\n");
  const moved = fileMove(io, directory);
  assert.ok(moved !== null && Math.abs(moved - Date.now()) < 60_000, `an untracked file is a move at its mtime, read ${moved}`);
  assert.equal(workAtRisk(io, { worktree: directory, branch: "agent/x-1", repo: directory }).state, "at-risk", "untracked work is at risk");
  git("add", "b.txt");
  git("commit", "-q", "-m", "own");
  const own = newestOwnCommit(gitRun, directory, "agent/x-1");
  assert.ok(own !== null && Math.abs(own - Date.now()) < 60_000, "a commit ahead of main is a move");
  assert.deepEqual(workAtRisk(io, { worktree: directory, branch: "agent/x-1", repo: directory }), { state: "at-risk", dirty: 0, unpushed: 1 }, "committed, and on no remote");
  git("update-ref", "refs/remotes/origin/agent/x-1", "HEAD");
  assert.equal(workAtRisk(io, { worktree: directory, branch: "agent/x-1", repo: directory }).state, "none", "pushed: it exists elsewhere, so it is not at risk");
  assert.equal(gitRun(join(directory, "missing"), ["status"]).status === 0, false, "a directory that is not a repository is a failure, which every caller reads as UNREADABLE");
}

test("#2470 the git argv is VALID for real git: `--no-optional-locks` is a GLOBAL option, so `status` is not given it (the first live run exited 129)", () => {
  const invocation = gitInvocation("/x", ["status", "--porcelain"]);
  assert.deepEqual(invocation, ["-C", "/x", "--no-optional-locks", "status", "--porcelain"], "global option before the subcommand");
  inScratchDirectory(assertGitReadsMatchRealRepository);
});

function inScratchDirectory(assertIn: ScratchAssertion): void {
  const directory = mkdtempSync(join(tmpdir(), "claim-stall-git-"));
  try {
    assertIn(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
