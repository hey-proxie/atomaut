/**
 * Split out of `src/work-gate-claim-stalled.test.ts` (part 4) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { afterEach, test } from "node:test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { WAKE_TTL_MS, readLedger, handoffBatches } from "./wake/session-endings.ts";
import { MAX_DELIVERIES } from "./wake/fyi-delivery-and-limits.ts";
import {
  performRelease, readDeliveredHandoffs, recoverInterruptedWork, recoverableWork, sessionMoved,
  keptClaimsPath, thrashEscalationPrompt,
} from "./wake/ci-class-and-spares.ts";
import { spawnedPrompt, deliver } from "./wake/fyi-queue.ts";
import { deliveryCounts, queueHandoff, readHandoffs, VOIDED } from "./wake/seat-reset.ts";
import { readLedgerDeliveries } from "./wake/merge-queue-wait.ts";
import { recentlyVoidedKeys } from "./wake.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import {
  workAtRisk, fileMove, RESTART_RESEND_WINDOW_MS, INTERRUPTED_TEXT, THRASH_TEXT, gitRun,
  gitInvocation, newestOwnCommit,
} from "./claim-stall/stall-causes-and-claim-readings.ts";
import {
  paneInterrupted, paneThrashed, killedDeliveries, readHerdrRestart, statMtime, pathExists,
} from "./claim-stall.ts";
import { forgetActivation } from "./plugins/active.ts";
import { hostFileWithoutStateDir } from "./lib/undeclared-host-fixture.ts";

import {
  BOX, BRANCH, INTERRUPTED_LINE, KEPT, MIN, NOW, RESTART, SPAWN_ORDER, STALL, THRASH_MESSAGE,
  WAKE_ENTRY, WT, delivery, herdrReading, key, ledgerOf, pane, releaseHost, spawnHost, withState,
} from "./work-gate-claim-stalled.test.support.ts";

afterEach(() => forgetActivation());

test("#2470 (7b) a kept record whose tree is GONE falls back to a fresh claim, and a refused adoption is a refusal that keeps the tree", () => {
  const gone = spawnHost({ kept: KEPT, treeGone: true });
  gone.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  assert.deepEqual(gone.claimArgs(), ["claim", "2407", "--session=worker-2407", "--branch=agent/one-instance-one-row-2407", "--worktree=../wt-2407"],
    "a record naming a path that no longer exists must not send the claim to adopt nothing");
  assert.deepEqual(gone.forgotten, [2407], "and the stale record is DROPPED (#2864), not left to be read again next tick");
  const refused = spawnHost({ kept: KEPT, claimStatus: 1 });
  const got = refused.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  assert.ok("refusal" in got);
  assert.equal(refused.execs.some((e) => e.args[1] === "decline"), false, "a claim that did not land has nothing to undo, and so removes nothing");
  // A claim that LANDED and then did not leave the tree is undone with `--keep-worktree`: an adopted tree is never removed by the undo.
  const vanishes = spawnHost({ kept: KEPT, vanish: true });
  assert.ok("refusal" in vanishes.claimer.claim(SPAWN_ORDER, "worker-2407", {}));
  const undo = vanishes.execs.find((e) => e.args[1] === "decline");
  assert.ok(undo !== undefined && undo.args.includes("--keep-worktree"), "the undo of an ADOPTED claim keeps the tree");
  // CONTROL: the same undo for a claim that created its own tree is the plain decline, which removes it -- as it always did.
  const own = spawnHost({ kept: null, vanish: true });
  own.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  assert.deepEqual(own.execs.find((e) => e.args[1] === "decline")?.args.slice(1), ["decline", "2407", "--session=worker-2407"]);
});

test("#2470 (7b) the prompt a respawn into a kept tree gets says the tree is NOT empty, and by whose work; a fresh spawn's prompt is unchanged", () => {
  const adopted = spawnedPrompt({ title: "t" }, { row: 2407, branch: BRANCH, worktree: WT, launchDir: "/x", adopted: { from: "worker-7", dirty: 3, unpushed: 2 } });
  assert.match(adopted, /THIS WORKTREE IS NOT EMPTY.*`worker-7`'s.*3 changed file\(s\) and 2 commit\(s\) that exist nowhere else/s);
  assert.match(adopted, /git log origin\/main\.\.HEAD/);
  const fresh = spawnedPrompt({ title: "t" }, { row: 2407, branch: BRANCH, worktree: WT, launchDir: "/x" });
  assert.equal(fresh.includes("NOT EMPTY"), false, "the control: without an adoption the sentence is not there");
  assert.equal(adopted.startsWith(fresh), true, "and it is an ADDITION to the ordinary prompt, not a replacement of it");
});

test("#2470 (9) a pane whose LAST line is `Interrupted` is read as interrupted; an ordinary idle pane is not", () => {
  assert.equal(paneInterrupted(pane("● Reading the row", INTERRUPTED_LINE)), true);
  assert.equal(paneInterrupted(pane("● Done.", "", "✻ Cooked for 1m 52s · done 15:56")), false, "CONTROL: a finished turn's pane");
  assert.equal(paneInterrupted(pane("※ recap: Goal: land draft PR #2497", "new task? /clear to save 142.9k tokens")), false, "CONTROL: worker-9's real idle pane");
  assert.equal(paneInterrupted(null), false);
  assert.equal(paneInterrupted(""), false);
});

test("#2470 (9) the needle is anchored to the LAST line: a session that QUOTES the sentence, or has moved on since, is not resumed", () => {
  assert.equal(paneInterrupted(pane(INTERRUPTED_LINE, "● Resumed. Reading the row again.")), false, "an old interruption with output after it");
  assert.equal(paneInterrupted(pane(`● The row says "${INTERRUPTED_TEXT}" is what a killed pane prints`, "● Done.")), false, "a quotation earlier in the output");
  assert.equal(paneInterrupted(`${INTERRUPTED_LINE}\n\n`), true, "a pane with NO input box is read from its own last line");
  // A DRAFT TYPED INTO THE BOX does not hide it: the last line is read ABOVE the top rule, not from the bottom of the pane.
  const typing = [INTERRUPTED_LINE, "", BOX, "❯ some half-typed prompt", BOX, "  status"].join("\n");
  assert.equal(paneInterrupted(typing), true);
});

test("#2470 (9) an interrupted pane yields a RESUME order -- a plain prompt, queued -- and an ordinary idle pane yields none", () => {
  withState((dir) => {
    const ledger = join(dir, "wake-ledger");
    const agents = [{ label: "worker-7", status: "idle" }, { label: "worker-9", status: "idle" }, { label: "worker-4", status: "working" }, { label: "ceo", status: "done" }];
    const lines = recoverInterruptedWork({ agents, ledgerPath: ledger, now: NOW, restartAt: null, moved: () => true, lastActive: () => NOW - 30 * MIN, log: () => {},
      run: herdrReading({ "worker-7": pane(INTERRUPTED_LINE), "worker-9": pane("● Done."), "worker-4": pane(INTERRUPTED_LINE), ceo: pane("✻ Cooked for 1m") }) });
    assert.deepEqual(lines.filter((line) => line.startsWith("RESUMING")), ["RESUMING worker-7: its pane's last line reads Interrupted"],
      "only the idle interrupted pane: a `working` session is mid-turn (not woken) and an ordinary idle one has nothing to resume");
    const queued = readHandoffs(join(dir, "prompt-session-handoffs"));
    assert.deepEqual(queued.map((h) => h.session), ["worker-7"]);
    assert.equal((queued[0] as { resume?: boolean }).resume, true, "queued as a RESUME: delivered plain");
    assert.match(queued[0].prompt, /NOTHING WAS CLEARED/);
    assert.match(queued[0].prompt, new RegExp(INTERRUPTED_TEXT));
    assert.equal((handoffBatches(queued)[0] as { resume?: boolean }).resume, true, "and the delivery order carries the flag to `deliver`");

    // IDEMPOTENT: the same pane one tick later is not resumed again inside a wake window, and IS once the window has passed.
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
  const run = (args: string[]) => { sent.push(args); return ""; };
  const order = { session: "worker-capture", causeKey: "handoff/worker-capture/ab", prompt: "You were interrupted." };
  deliver([{ ...order, resume: true }], [{ label: "worker-capture", status: "idle" }], ["worker-capture"], { run });
  assert.equal(sent.some((a) => a.includes("/clear")), false, "the resume goes straight in: the context is what it is for");
  assert.equal(sent.filter((a) => a.includes("prompt")).length, 1);
});

test("#2745 (1,2) a pane whose last TURN ended in the thrash guard is read as thrashed; an ordinary idle pane is not", () => {
  assert.equal(paneThrashed(pane(THRASH_MESSAGE, "✻ Baked for 7s · done 9:56")), true);
  assert.equal(paneThrashed(pane("● Done.", "", "✻ Cooked for 1m 52s · done 15:56")), false, "CONTROL: a finished turn's pane");
  assert.equal(paneThrashed(pane("※ recap: Goal: land draft PR #2497", "new task? /clear to save 142.9k tokens")), false, "CONTROL: an ordinary idle pane");
  assert.equal(paneThrashed(pane(INTERRUPTED_LINE)), false, "CONTROL: an interrupted pane is not a thrashed one");
  assert.equal(paneThrashed(null), false);
  assert.equal(paneThrashed(""), false);
});

test("#2745 (2) the needle is anchored to the LAST paragraph, past Claude Code's own completion footer, not the last line", () => {
  // NO FOOTER: a pane with no input box (or one whose process ended before printing its own footer) is read from its own last paragraph.
  assert.equal(paneThrashed(THRASH_MESSAGE), true, "a pane with NO input box, and no footer, is read from its own last paragraph");
  assert.equal(paneThrashed(`${THRASH_MESSAGE}\n\n`), true, "trailing blank lines are not the paragraph");
  // A SESSION DISCUSSING THIS ROW (this very file, read into its own pane) is not resumed for it: the quotation is not the FINAL paragraph
  // once real commentary follows it, exactly the shape `paneInterrupted`'s own equivalent test guards.
  assert.equal(paneThrashed(pane(`● The row says \`${THRASH_TEXT}\` is what the guard prints`, "", "● Done.")), false, "a quotation earlier in the output");
  // A DRAFT TYPED INTO THE BOX does not hide it: the last paragraph is read ABOVE the top rule, not from the bottom of the pane.
  const typing = [THRASH_MESSAGE, "", BOX, "❯ some half-typed prompt", BOX, "  status"].join("\n");
  assert.equal(paneThrashed(typing), true);
});

test("#2745 (3,4) a thrashed pane is NEVER answered with the same order it just got: it is not resumed, and `product-manager` is told instead", () => {
  withState((dir) => {
    const ledger = join(dir, "wake-ledger");
    const agents = [{ label: "worker-2623", status: "idle" }, { label: "worker-7", status: "idle" }, { label: "worker-9", status: "idle" }];
    const lines = recoverInterruptedWork({ agents, ledgerPath: ledger, now: NOW, restartAt: null, moved: () => true, lastActive: () => NOW - 30 * MIN, log: () => {},
      run: herdrReading({ "worker-2623": pane(THRASH_MESSAGE, "✻ Baked for 5h 24m · done 07:46"), "worker-7": pane(INTERRUPTED_LINE), "worker-9": pane("● Done.") }) });
    assert.deepEqual(lines.filter((line) => line.startsWith("ESCALATING")),
      ["ESCALATING worker-2623 to product-manager: its last turn ended in the autocompact thrash guard"]);
    assert.equal(lines.some((line) => line.includes("RESUMING worker-2623")), false, "NOT a resume: the defect this exists to stop, not repeat");
    // worker-7's ordinary interrupted-pane handling is unaffected: both readings share one pane fetch per session (`texts`), not two.
    assert.deepEqual(lines.filter((line) => line.startsWith("RESUMING")), ["RESUMING worker-7: its pane's last line reads Interrupted"]);

    const queued = readHandoffs(join(dir, "prompt-session-handoffs"));
    const escalation = queued.find((h) => h.session === "product-manager");
    assert.ok(escalation !== undefined);
    assert.equal((escalation as { resume?: boolean }).resume, undefined, "an order to `product-manager`, not a resume of `worker-2623`");
    assert.match(escalation!.prompt, /worker-2623/);
    assert.match(escalation!.prompt, new RegExp(THRASH_TEXT.replace(/[:.]/g, "\\$&")));
    assert.match(escalation!.prompt, /NOT RESUMED/);
    assert.equal(queued.some((h) => h.session === "worker-2623"), false, "worker-2623 itself gets nothing");
    assert.equal(escalation!.prompt, thrashEscalationPrompt("worker-2623"));

    // IDEMPOTENT, exactly like the interrupted-pane case: not escalated again inside a wake window, and is once it has passed.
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

test("#2470 (11b) POSITIVE CONTROLS: inside the window with no move is killed; before it, after a move, or after the restart is not", () => {
  const never = () => false;
  assert.deepEqual(killedDeliveries({ deliveries: [delivery(68)], at: RESTART, moved: never }).length, 1, "the 68-second case that started this row");
  assert.deepEqual(killedDeliveries({ deliveries: [delivery(RESTART_RESEND_WINDOW_MS / 1000 + 60)], at: RESTART, moved: never }), [], "BEFORE the window");
  assert.deepEqual(killedDeliveries({ deliveries: [delivery(68)], at: RESTART, moved: () => true }), [], "followed by a move");
  assert.deepEqual(killedDeliveries({ deliveries: [{ session: "s", at: RESTART + 1000, key: "k" }], at: RESTART, moved: never }), [], "the re-send itself is stamped AFTER the restart");
  const asked: number[][] = [];
  killedDeliveries({ deliveries: [delivery(68)], at: RESTART, until: RESTART + 5 * 3_600_000, moved: (_s, from, to) => { asked.push([from, to]); return false; } });
  assert.deepEqual(asked, [[RESTART - 68_000, RESTART + 5 * 3_600_000]], "asked from the delivery to `until`: late notice reads through to now");
});

test("#2470 (11d) a VOIDED delivery is not live and does not spend MAX_DELIVERIES: the re-send REPLACES it in the run", () => {
  // An action cause is re-offered no more than once per window, so the deliveries are 25 minutes apart, the last one the killed one.
  const killedAt = NOW - 60_000;
  const fired = Array.from({ length: MAX_DELIVERIES }, (_v, i) => `${killedAt - (MAX_DELIVERIES - 1 - i) * 25 * 60_000}\t${key}`);
  const before = ledgerOf(...fired);
  const read = (text: string) => readLedger("/l", (() => text) as never, NOW, new Set());
  assert.equal(read(before).has(key), true, "delivered, so the ordinary path would drop the gate's order for the window");
  assert.equal(deliveryCounts("/l", (() => before) as never).get(key), MAX_DELIVERIES, "and the run is AT the cap");
  const voided = ledgerOf(...fired, `${NOW}\t${VOIDED}\t${key}\t${killedAt}`);
  assert.equal(read(voided).has(key), false, "voided: offered again");
  assert.equal(deliveryCounts("/l", (() => voided) as never).get(key), MAX_DELIVERIES - 1, "and the count is where it was before the killed delivery");
  // Through `deliver`, the whole point: at the cap the order is STUCK; after the void it is SENT.
  const agents = [{ label: "worker-9", status: "idle" }];
  const order = { session: "worker-9", causeKey: key, prompt: "p", resume: true };
  const stuck = deliver([order], agents, ["worker-9"], { run: () => "", counts: deliveryCounts("/l", (() => before) as never) });
  assert.deepEqual([stuck.sent.length, stuck.stuck.length], [0, 1], "control: without the void the breaker holds it");
  const freed = deliver([order], agents, ["worker-9"], { run: () => "", counts: deliveryCounts("/l", (() => voided) as never) });
  assert.deepEqual([freed.sent.length, freed.stuck.length], [1, 0], "with it the order goes out");
  // A VOIDED line takes back ONE delivery and only the one it names: an earlier live delivery still holds the key.
  const two = ledgerOf(`${NOW - 30 * 60_000}\t${key}`, `${NOW - 60_000}\t${key}`, `${NOW}\t${VOIDED}\t${key}\t${NOW - 60_000}`);
  assert.equal(read(two).has(key), false, "the older one is past its window, so it is not live either");
});

test("#2470 (11) a killed CAUSE delivery is re-sent once, as a resume, and the recent VOIDED keys are what mark it", () => {
  withState((dir) => {
    const ledger = join(dir, "wake-ledger");
    writeFileSync(ledger, ledgerOf(`${RESTART - 68_000}\t${key}`, `${RESTART - 3 * 3_600_000}\t${key}old`));
    const args = { agents: [{ label: "worker-9", status: "idle" }], ledgerPath: ledger, now: RESTART + 90_000, restartAt: RESTART, lastActive: () => null, log: () => {},
      run: herdrReading({ "worker-9": pane("● Done.") }) };
    const first = recoverInterruptedWork({ ...args, moved: () => false });
    assert.deepEqual(first, [`RE-SENDING ${key} to worker-9: delivered 2026-09-25T12:00:45.000Z and the target made no move before the interruption (VOIDED on the ledger)`]);
    assert.equal(readLedger(ledger, readFileSync as never, args.now, new Set()).has(key), false, "no longer live: the gate's order is offered again");
    assert.deepEqual([...recentlyVoidedKeys(ledger, args.now - WAKE_TTL_MS)], [key], "and wake marks exactly that key as a resume");
    assert.equal(readLedgerDeliveries(ledger).some((d) => d.key === key), false, "a voided delivery is not a delivery");
    // ONCE PER RESTART: the same restart, one tick later, re-sends nothing -- and so does a re-run that finds the ledger already voided.
    assert.deepEqual(recoverInterruptedWork({ ...args, now: args.now + 2 * MIN, moved: () => false }), []);
    assert.equal(readFileSync(ledger, "utf8").split("\n").filter((line) => line.includes(VOIDED)).length, 1);
    assert.equal(JSON.parse(readFileSync(join(dir, "restart-resends.json"), "utf8")).restartAt, RESTART, "the restart acted on is remembered");
  });
});

test("#2470 (11b) an AUTHORED order is re-sent from its retained text as a fresh live line, and only when its target made no move", () => {
  /** A queue holding one order DELIVERED 68 seconds before the restart, and the args a tick that notices it 90 seconds after would pass. */
  const setup = (dir: string) => {
    const queue = join(dir, "prompt-session-handoffs");
    queueHandoff(queue, { session: "worker-9", prompt: "Please close out #2220.", decision: true, now: RESTART - 300_000 });
    writeFileSync(queue, `${JSON.stringify({ delivered: readHandoffs(queue)[0].id, at: RESTART - 68_000 })}\n`, { flag: "a" });
    return { queue, args: { agents: [{ label: "worker-9", status: "idle" }], ledgerPath: join(dir, "wake-ledger"), now: RESTART + 90_000,
      restartAt: RESTART, lastActive: () => null, log: () => {}, run: herdrReading({ "worker-9": pane("● Done.") }) } };
  };
  withState((dir) => {
    const { queue, args } = setup(dir);
    assert.deepEqual(readHandoffs(queue), [], "delivered: retired from the live queue");
    assert.deepEqual(readDeliveredHandoffs(queue).map((h) => [h.session, h.prompt, h.decision, h.at]), [["worker-9", "Please close out #2220.", true, RESTART - 68_000]]);
    // A target that did not move: the SAME text is live again, carrying the flag that spares it the clear.
    assert.equal(recoverInterruptedWork({ ...args, moved: () => false }).length, 1);
    const live = readHandoffs(queue);
    assert.deepEqual(live.map((h) => [h.session, h.prompt]), [["worker-9", "Please close out #2220."]]);
    assert.equal((live[0] as { resume?: boolean }).resume, true);
    assert.equal((handoffBatches(live)[0] as { resume?: boolean }).resume, true);
  });
  // THE CONTROL, one thing changed: a target that MOVED is left alone, and nothing is queued for it.
  withState((dir) => {
    const { queue, args } = setup(dir);
    assert.deepEqual(recoverInterruptedWork({ ...args, moved: () => true }), []);
    assert.deepEqual(readHandoffs(queue), [], "nothing was queued for a session that acted");
  });
});

test("#2470 (11b) an INTERRUPTED pane with NO restart in view marks its own recent deliveries as killed, and only its own", () => {
  withState((dir) => {
    const ledger = join(dir, "wake-ledger");
    const mine = `worker-7/claimed-row-amended/row-1/x`;
    writeFileSync(ledger, ledgerOf(`${NOW - 10 * MIN}\t${mine}`, `${NOW - 3 * 3_600_000}\t${mine}old`, `${NOW - 10 * MIN}\tworker-9/answer-owed/row-2/y`));
    const agents = [{ label: "worker-7", status: "idle" }, { label: "worker-9", status: "idle" }];
    const run = herdrReading({ "worker-7": pane(INTERRUPTED_LINE), "worker-9": pane("● Done.") });
    const lines = recoverInterruptedWork({ agents, ledgerPath: ledger, now: NOW, restartAt: null, moved: () => false, lastActive: () => NOW - 30 * MIN, log: () => {}, run });
    assert.deepEqual(lines.filter((line) => line.startsWith("RE-SENDING")).map((line) => line.split(" ")[1]), [mine],
      "the interrupted session's delivery inside the window is voided; an older one is not, and neither is the ordinary idle session's");
    assert.equal(readLedger(ledger, readFileSync as never, NOW, new Set()).has(mine), false, "so the gate's order is offered again");
    assert.equal(readLedger(ledger, readFileSync as never, NOW, new Set()).has("worker-9/answer-owed/row-2/y"), true, "and the other session's delivery still holds");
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

test("#2470 the common tick reads NEITHER ledger: with no fresh restart and no interrupted pane the deliveries are never asked for", () => {
  const explode = () => { throw new Error("the ledgers were read on a tick with nothing to recover"); };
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

test("#2470 the git argv is VALID for real git: `--no-optional-locks` is a GLOBAL option, so `status` is not given it (the first live run exited 129)", () => {
  const invocation = gitInvocation("/x", ["status", "--porcelain"]);
  assert.deepEqual(invocation, ["-C", "/x", "--no-optional-locks", "status", "--porcelain"], "global option before the subcommand");
  const dir = mkdtempSync(join(tmpdir(), "claim-stall-git-"));
  try {
    const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { env: sandboxGitEnv(), encoding: "utf8" });
    git("init", "-q", "-b", "main");
    git("config", "user.email", "t@example.invalid");
    git("config", "user.name", "t");
    writeFileSync(join(dir, "a.txt"), "one\n");
    git("add", "a.txt");
    git("commit", "-q", "-m", "base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("checkout", "-q", "-b", "agent/x-1");
    const io = { git: gitRun, exists: pathExists, mtime: statMtime };
    assert.equal(gitRun(dir, ["status", "--porcelain", "--untracked-files=all", "-z"]).status, 0, "real git accepts the argv every reader here builds");
    assert.deepEqual(workAtRisk(io, { worktree: dir, branch: "agent/x-1", repo: dir }), { state: "none", dirty: 0, unpushed: 0 }, "clean, and nothing ahead");
    assert.equal(newestOwnCommit(gitRun, dir, "agent/x-1"), null, "a branch not ahead of main has NO commit of its own: its tip's date is main's");
    assert.equal(newestOwnCommit(gitRun, dir, "origin/agent/x-1"), null, "a ref that does not exist is `null`, not a failure");
    writeFileSync(join(dir, "b.txt"), "two\n");
    const moved = fileMove(io, dir);
    assert.ok(moved !== null && Math.abs(moved - Date.now()) < 60_000, `an untracked file is a move at its mtime, read ${moved}`);
    assert.equal(workAtRisk(io, { worktree: dir, branch: "agent/x-1", repo: dir }).state, "at-risk", "untracked work is at risk");
    git("add", "b.txt");
    git("commit", "-q", "-m", "own");
    const own = newestOwnCommit(gitRun, dir, "agent/x-1");
    assert.ok(own !== null && Math.abs(own - Date.now()) < 60_000, "a commit ahead of main is a move");
    assert.deepEqual(workAtRisk(io, { worktree: dir, branch: "agent/x-1", repo: dir }), { state: "at-risk", dirty: 0, unpushed: 1 }, "committed, and on no remote");
    git("update-ref", "refs/remotes/origin/agent/x-1", "HEAD");
    assert.equal(workAtRisk(io, { worktree: dir, branch: "agent/x-1", repo: dir }).state, "none", "pushed: it exists elsewhere, so it is not at risk");
    assert.equal(gitRun(join(dir, "missing"), ["status"]).status === 0, false, "a directory that is not a repository is a failure, which every caller reads as UNREADABLE");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2470 the wake ENTRY performs the gate's release order, and one that does NOT land is an ATTENTION exit with a line, never a quiet tick", () => {
  const dir = mkdtempSync(join(tmpdir(), "claim-stall-tick-"));
  try {
    const stub = join(dir, "herdr");
    writeFileSync(stub, `#!/bin/sh
case "$*" in
  *"workspace list"*) echo '{"result":{"workspaces":[{"label":"worker-7","workspace_id":"w1","agent_status":"idle"}]}}';;
  *"workspace close"*) echo "herdr: refused" >&2; exit 1;;
  *) echo '{}';;
esac
`);
    chmodSync(stub, 0o755);
    // `gh` is a STUB too: the release reads the row's labels before it closes anything, and nothing here may reach the real one.
    const ghStub = join(dir, "gh");
    writeFileSync(ghStub, `#!/bin/sh
echo '{"labels":[{"name":"in-progress"},{"name":"session:worker-7"}]}'
`);
    chmodSync(ghStub, 0o755);
    const release = { session: "worker-7", cause: "claim-stalled", subject: "row-2407", discriminator: "release-stalled", prompt: "RELEASE",
      causeKey: "worker-7/claim-stalled/row-2407/release-stalled",
      release: { row: 2407, session: "worker-7", why: "stalled", branch: null, worktree: null, idleMinutes: 250, nudgedAt: 1 } };
    const tick = (stdin: string) => spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${join(dir, "wake-ledger")}`, `--worktrees-dir=${dir}`], {
      input: stdin, encoding: "utf8", env: { ...process.env, HOME: dir, ATOMAUT_HOST: hostFileWithoutStateDir(), PATH: `${dir}:${process.env.PATH ?? ""}` } });
    const ran = tick(`${JSON.stringify(release)}\n`);
    assert.match(ran.stdout, /NOT RELEASED worker-7's workspace could not be closed/, ran.stdout + ran.stderr);
    assert.match(ran.stderr, /UNDELIVERED claim release not done -- worker-7's workspace could not be closed -- nothing was changed/);
    assert.equal(ran.status, 1, "the release did not land: ATTENTION, the same exit an order with nowhere to go gets");
    // THE CONTROL: with nothing to deliver at all the same entry is QUIET, so the exit above is the release's doing.
    const quiet = tick("");
    assert.deepEqual([quiet.status, quiet.stdout], [0, ""]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2470 a release is REFUSED, before anything is closed, when the row no longer carries the holder's label (or the labels cannot be read)", () => {
  const gone = releaseHost({ labels: ["in-progress", "session:worker-9"], world: { unpushed: 1 } });
  const got = performRelease(STALL, gone.deps);
  assert.equal(got.released, false);
  assert.match(got.why, /`session:worker-7` is no longer on #2407 -- a stale order/);
  assert.deepEqual([gone.runs.some((a) => a.includes("close")), gone.decline(), gone.comments().length], [false, undefined, 0],
    "a stale order must not end whatever now runs under a REUSED address, and must not touch the row");
  const unreadable = releaseHost({ labels: null, world: { unpushed: 1 } });
  assert.match(performRelease(STALL, unreadable.deps).why, /could not read #2407's labels -- not released, retried next tick/);
  assert.equal(unreadable.runs.some((a) => a.includes("close")), false);
  assert.equal(performRelease(STALL, releaseHost({ world: { unpushed: 1 } }).deps).released, true, "CONTROL: the holder still holds it");
});
