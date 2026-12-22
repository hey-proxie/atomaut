/**
 * Split out of `src/work-gate-claim-stalled.test.ts` (part 5) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { afterEach, test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import assert from "node:assert/strict";
import { claimStallsNow } from "./work-gate/claim-stall-tick.ts";
import { readElsewherePrs } from "./work-gate/reads.ts";
import {
  performRelease, recoverableWork, pruneGoneKeptClaims, readKeptClaims, writeKeptClaims,
} from "./wake/ci-class-and-spares.ts";
import { deliver, PRIMARY_CHECKOUT } from "./wake/fyi-queue.ts";
import { ROW_CLAIM_FLAGS } from "./row-claim.ts";
import { unknownFlags } from "./lib/cli-flags.ts";
import { moduleSource } from "./lib/source-text-reads.ts";
import {
  STALL_INTERVAL_MS, INTERRUPTED_SETTLE_MS, claimReading, claimFactsFrom, readClaim,
} from "./claim-stall/stall-causes-and-claim-readings.ts";
import { WORKER_STATE_DIR, writeDeclaration, type Declaration } from "./worker-state.ts";
import { forgetActivation } from "./plugins/active.ts";
import { hostFileWithoutStateDir } from "./lib/undeclared-host-fixture.ts";

import {
  BARE, BRANCH, CLEAN, ELSEWHERE_PR, IDLE_FOR_N, IDLE_HOLDER, INTERRUPTED_LINE, KEPT,
  MERGED_ELSEWHERE, MIN, NOW, NUDGED_WITH_A_PR_OPEN, N_MIN, OPEN_PR, REPO, SPAWN_ORDER, STALL,
  WAKE_ENTRY, ago, claim, goneWith, holderWith, host, initRepoWithMergedBranch, iso, keptScratch,
  pane, releaseHost, row, spawnHost, tickWith, unreviewedPr,
} from "./work-gate-claim-stalled.test.support.ts";
import type { Facts } from "./work-gate-claim-stalled.test.support.ts";

afterEach(() => forgetActivation());

test("#2470 the release comment says the truth about the pool: a row that was NOT `ready` before the claim is not back in it", () => {
  const notReady = releaseHost({ wasNotReady: true, world: { unpushed: 1 } });
  assert.equal(performRelease(STALL, notReady.deps).released, true);
  assert.match(notReady.comment(), /NOT `ready` before it was claimed, so it is NOT back in the pool: `product-manager` promotes it again/);
  assert.equal(/back in the pool, and a fresh instance takes it/.test(notReady.comment()), false);
  const ready = releaseHost({ world: { unpushed: 1 } });
  performRelease(STALL, ready.deps);
  assert.match(ready.comment(), /back in the pool, and a fresh instance takes it/, "CONTROL: a row that was `ready` is");
});

test("#2470 a NUDGE is a plain prompt: it carries `resume`, and a standing seat is not `/clear`ed before it", () => {
  const { orders } = tickWith({ commit: null }, [claim(N_MIN + 200, { session: "worker-capture" })], { rows: [row(2407, ["in-progress", "session:worker-capture"])] });
  assert.equal(orders[0].resume, true);
  const sent: string[][] = [];
  deliver([orders[0] as never], [{ label: "worker-capture", status: "idle" }], ["worker-capture"], { run: (args: string[]) => { sent.push(args); return ""; } });
  assert.equal(sent.some((a) => a.includes("/clear")), false, "a standing seat mid-build keeps the context the nudge is ABOUT");
  assert.equal(sent.filter((a) => a.includes("prompt")).length, 1);
});

test("#2470 with the open ROWS or the open PULL REQUESTS unread, NOTHING is evaluated and nothing is written (a refusal is not 'none open')", () => {
  const calls: string[] = [];
  const log: string[] = [];
  const deps = { tick: (() => { calls.push("tick"); return []; }) as never, merged: (() => { calls.push("merged"); return null; }) as never,
    elsewhere: (() => { calls.push("elsewhere"); return undefined; }) as never, log: (line: string) => log.push(line) };
  assert.deepEqual(claimStallsNow(null, [], [], deps), []);
  assert.deepEqual(claimStallsNow([row(2407)], [], null, deps), []);
  assert.deepEqual(calls, [], "neither the tick nor the merged-PR read ran");
  assert.match(log.join(""), /open rows could not be read.*open pull requests could not be read/s);
  claimStallsNow([row(2407)], [], [], deps);
  assert.deepEqual(calls, ["merged", "elsewhere", "tick"], "CONTROL: with both read, a claimed row asks for the merged list and the other repository's, and runs the tick");
  calls.length = 0;
  claimStallsNow([{ number: 1, labels: [] }], [], [], deps);
  assert.deepEqual(calls, ["tick"], "and a tick with nothing claimed pays for neither the merged-PR read nor the other repository's");
});

test("#2470 an EXPECTED hold (a blocked holder with work) is not said every tick; a read that could not be made is", () => {
  const expected = tickWith({ unpushed: 2 }, [claim(20)], { blockedBy: [2258] });
  assert.deepEqual(expected.orders, []);
  assert.equal(/HELD/.test(expected.log.join("")), false, "expected: silent");
  const unreadable = tickWith({ broken: 128 }, [claim(20)], { blockedBy: [2258] });
  assert.match(unreadable.log.join(""), /#2407 \(worker-7\) is HELD, not released: blocked, and the worktree could not be read/, "CONTROL: an unreadable worktree is said");
});

test("#2470 (9) a pane interrupted for LESS than the settle time is left alone (a person who pressed Esc is about to type); a settled one is resumed", () => {
  const agents = [{ label: "worker-7", status: "idle" }];
  const seen = (lastActive: number | null) => recoverableWork({ now: NOW, restartAt: null, actedRestart: null, agents, paneText: () => pane(INTERRUPTED_LINE),
    lastActive: () => lastActive, deliveries: () => [], moved: () => false, resentAt: {} }).interrupted;
  assert.deepEqual(seen(NOW - 2 * MIN), [], "silent for 2 minutes: a person may be typing");
  assert.deepEqual(seen(NOW - INTERRUPTED_SETTLE_MS + 1), [], "one millisecond short");
  assert.deepEqual(seen(NOW - INTERRUPTED_SETTLE_MS), ["worker-7"], "settled: resumed");
  assert.deepEqual(seen(null), [], "a session whose last activity cannot be established is left alone");
  assert.match(moduleSource("wake.ts"), /if you were stopped on purpose, say so on the row and stop/,
    "and the prompt itself tells a deliberately stopped session what to do");
});

test("#2841 every argv wake.ts sends to row-claim.ts passes row-claim's REAL flag guard, and the guard refuses one flag short of that", () => {
  // Callers covered: `performRelease` (decline: --keep-worktree, --predecessor-gone, --answer=), `spawnClaimer.claim` (claim: fresh and --adopt=),
  // and `releaseClaim`'s undo (decline, plain and --keep-worktree). Those are every `ROW_CLAIM` spawn in wake.ts; no other src/ file spawns it.
  const argvs: { from: string; args: string[] }[] = [];
  const release = (options: { answer?: string; spare?: boolean }, from: string) => {
    const scene = releaseHost({ world: { dirty: [{ file: "a.mjs", ago: 900 }], unpushed: 2 } });
    performRelease({ ...STALL, ...(options.answer === undefined ? {} : { answer: options.answer }) }, scene.deps);
    argvs.push({ from, args: scene.decline()!.args.slice(1) });
  };
  release({}, "performRelease, gone worker, tree kept");
  release({ answer: "product-manager" }, "performRelease with --answer=");
  const adopt = spawnHost({ kept: KEPT });
  adopt.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  argvs.push({ from: "spawnClaimer.claim --adopt=", args: adopt.claimArgs() });
  const fresh = spawnHost({ kept: null });
  fresh.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  argvs.push({ from: "spawnClaimer.claim fresh", args: fresh.claimArgs() });
  const undone = spawnHost({ kept: KEPT, vanish: true });
  undone.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  argvs.push({ from: "releaseClaim undo, adopted", args: undone.execs.find((e) => e.args[1] === "decline")!.args.slice(1) });

  assert.ok(argvs.some((a) => a.args.includes("--predecessor-gone")), "the population includes the flag this row is about");
  for (const { from, args } of argvs) {
    assert.deepEqual(unknownFlags(args.slice(1), ROW_CLAIM_FLAGS), [], `${from}: ${args.join(" ")}`);
  }
  // THE POSITIVE CONTROL: the same argv against the list WITHOUT `--predecessor-gone` is refused, as it was on main since #2748.
  const without = ROW_CLAIM_FLAGS.filter((f: string) => f !== "--predecessor-gone");
  const gone = argvs.find((a) => a.args.includes("--predecessor-gone"))!;
  assert.deepEqual(unknownFlags(gone.args.slice(1), without), ["--predecessor-gone"]);
});

test("#2864 the claim DROPS a kept record whose tree is gone and deletes its leftover branch with `-d` BEFORE claiming; a record whose tree exists is untouched", () => {
  const gone = spawnHost({ kept: KEPT, treeGone: true });
  gone.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  const deletes = gone.execs.filter((e) => e.args[0] === "git" && e.args[1] === "branch");
  assert.deepEqual(deletes.map((e) => e.args), [["git", "branch", "-d", BRANCH]], "`-d`, never `-D`, on the recorded branch");
  assert.ok(gone.execs.indexOf(deletes[0]) < gone.execs.findIndex((e) => e.args[1] === "claim"), "before the claim that would refuse over it");
  // THE CONTROL: the tree exists, so the record is adopted and nothing is deleted.
  const kept = spawnHost({ kept: KEPT });
  kept.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  assert.equal(kept.execs.some((e) => e.args[0] === "git" && e.args[1] === "branch"), false);
});

test("#2864 pruneGoneKeptClaims over a REAL repo: a gone tree's record goes and its MERGED branch with it; an UNMERGED branch stays and is named; an existing tree's record is untouched", () => {
  const scratch = keptScratch();
  try {
    const live = join(scratch.root, "live-tree");
    writeFileSync(scratch.keptPath, JSON.stringify({
      9: scratch.record("agent/merged-9", join(scratch.root, "gone-a")),
      8: scratch.record("agent/unmerged-8", join(scratch.root, "gone-b")),
      7: scratch.record("agent/live-7", live),
    }));
    // The kept tree for #7 exists on disk; the other two were removed.
    execFileSync("mkdir", [live]);
    const lines = pruneGoneKeptClaims(scratch.keptPath, { primary: scratch.root, env: {} });
    assert.deepEqual(Object.keys(readKeptClaims(scratch.keptPath)), ["7"], "exactly the records whose trees are gone are dropped");
    assert.deepEqual(scratch.branches().sort(), ["agent/unmerged-8", "main"], "the merged branch is deleted; the unmerged one is NEVER deleted");
    assert.equal(lines.length, 2);
    assert.match(lines.find((line) => line.includes("#9")) ?? "", /deleted its merged branch agent\/merged-9/);
    assert.match(lines.find((line) => line.includes("#8")) ?? "", /left the branch agent\/unmerged-8/);
    // IDEMPOTENT: the second tick has nothing left to say.
    assert.deepEqual(pruneGoneKeptClaims(scratch.keptPath, { primary: scratch.root, env: {} }), []);
    assert.deepEqual(Object.keys(readKeptClaims(scratch.keptPath)), ["7"]);
  } finally { rmSync(scratch.root, { recursive: true, force: true }); }
});

test("#2864 a record is dropped even when git REFUSES the branch, so the refusal that follows is the claim's own and names the branch", () => {
  const scratch = keptScratch();
  try {
    writeKeptClaims(scratch.keptPath, { 8: scratch.record("agent/unmerged-8", join(scratch.root, "gone")) });
    pruneGoneKeptClaims(scratch.keptPath, { primary: scratch.root, env: {} });
    assert.deepEqual(readKeptClaims(scratch.keptPath), {});
    assert.ok(scratch.branches().includes("agent/unmerged-8"));
  } finally { rmSync(scratch.root, { recursive: true, force: true }); }
});

test("#2864 the wake ENTRY prunes a gone tree's kept record on a QUIET tick -- empty stdin, nothing queued -- and a record whose tree exists survives it", () => {
  const dir = mkdtempSync(join(tmpdir(), "a11y-2864-tick-"));
  try {
    // The tick's primary under `--worktrees-dir=<dir>` is `<dir>/<basename of the real primary>`: make THAT a real repo with a merged branch.
    const primary = join(dir, basename(PRIMARY_CHECKOUT));
    execFileSync("mkdir", [primary]);
    const git = initRepoWithMergedBranch(primary);
    const live = join(dir, "live-tree");
    execFileSync("mkdir", [live]);
    const record = (branch: string, worktree: string) => ({ worktree, branch, from: "worker-1", at: NOW, why: "merged", dirty: 0, unpushed: 0 });
    writeFileSync(join(dir, "kept-claims.json"), JSON.stringify({ 9: record("agent/merged-9", join(dir, "gone")), 7: record("agent/live-7", live) }));
    const tick = () => spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${join(dir, "wake-ledger")}`, `--worktrees-dir=${dir}`], {
      input: "", encoding: "utf8", env: { ...process.env, HOME: dir, ATOMAUT_HOST: hostFileWithoutStateDir(), PATH: process.env.PATH ?? "" } });
    const ran = tick();
    assert.equal(ran.status, 0, ran.stdout + ran.stderr);
    assert.match(ran.stdout, /DROPPED the kept record .*deleted its merged branch agent\/merged-9 \(#9\)/);
    assert.deepEqual(Object.keys(readKeptClaims(join(dir, "kept-claims.json"))), ["7"]);
    assert.equal(git("branch", "--list", "agent/merged-9").trim(), "", "the merged leftover branch went with it");
    // A SECOND quiet tick has nothing to say: the exit is the same and the output is empty.
    const again = tick();
    assert.deepEqual([again.status, again.stdout], [0, ""]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("#3075 (8) an OPEN edge and an empty home list do NOT release a claim whose branch has an open PR in the OTHER repository: it reads `pr-owned`", () => {
  const held = tickWith(CLEAN, [claim(20)], { blockedBy: [2258], elsewhere: { open: [ELSEWHERE_PR], merged: [] } });
  assert.deepEqual(held.orders, []);
  const facts = claimFactsFrom({ row: 2407, session: "worker-7", waiting: null, blockedBy: [2258], comments: [claim(20)], openPrs: [], mergedPrs: [],
    elsewhere: { open: [ELSEWHERE_PR], merged: [] }, repo: REPO }, host(CLEAN).io) as Facts;
  assert.equal(readClaim(facts, { now: NOW, restartAt: null, nudge: null }).kind, "pr-owned");
  assert.deepEqual(facts.ownPrs, [ELSEWHERE_PR], "the idle-claimant overlay is handed the pull request too, whichever repository it is in");
});

test("#3075 (8) POSITIVE CONTROLS: no PR in either repository IS still released; a PR in THIS repository is unchanged; another row's PR over there is nobody's", () => {
  const none = tickWith(CLEAN, [claim(20)], { blockedBy: [2258], elsewhere: { open: [], merged: [] } });
  assert.equal(none.orders[0].release!.why, "blocked", "the rule keeps firing for its real subject");
  assert.deepEqual(none.orders[0].release!.edges, [2258]);
  const home = { number: 9, headRefName: BRANCH };
  assert.deepEqual(tickWith(CLEAN, [claim(20)], { blockedBy: [2258], prs: [home], elsewhere: { open: [], merged: [] } }).orders, [], "home PR, other repo empty");
  assert.deepEqual(tickWith(CLEAN, [claim(20)], { blockedBy: [2258], prs: [home] }).orders, [], "home PR, a project with one code repository: exactly as before");
  const other = { ...ELSEWHERE_PR, headRefName: "agent/some-other-row-2500" };
  assert.equal(tickWith(CLEAN, [claim(20)], { blockedBy: [2258], elsewhere: { open: [other], merged: [] } }).orders[0].release!.why, "blocked");
  assert.equal(tickWith(CLEAN, [claim(20)], { blockedBy: [2258] }).orders[0].release!.why, "blocked", "no `elsewhere` at all: the single-repository project");
});

test("#3075 an OTHER repository whose open list could not be read SKIPS the claim with a reason, and never releases it", () => {
  const unread = tickWith(CLEAN, [claim(20)], { blockedBy: [2258], elsewhere: { open: null, merged: [] } });
  assert.deepEqual(unread.orders, []);
  assert.match(unread.log.join(""), /#2407: the other tracked repository's open pull requests could not be read.* -- not evaluated\./);
  assert.equal(tickWith(CLEAN, [claim(20)], { blockedBy: [2258], elsewhere: { open: [], merged: [] } }).orders.length, 1,
    "CONTROL: the same claim with the list read as empty IS released, so the skip is the unread list's and nothing else's");
  const stalled = tickWith({ commit: 40, push: 40 }, [claim(600)], { elsewhere: { open: null, merged: null } });
  assert.deepEqual(stalled.orders, [], "and a quiet claim is not nudged on a list it could not read either");
});

test("#3075 (10) a PR MERGED in the other repository releases like a home one, and an unread merged list there costs a release, never causes one", () => {
  const merged = [{ number: 38, headRefName: BRANCH, mergedAt: iso(ago(30)), repoKey: "agent-org", repo: "a11ign/agent-org" }];
  const { orders } = tickWith({ commit: 40, push: 40 }, [claim(600)], { merged: [], elsewhere: { open: [], merged } });
  assert.equal(orders[0].release!.why, "merged");
  assert.equal(orders[0].release!.mergedPr, 38);
  assert.equal(tickWith({ commit: 40, push: 40 }, [claim(600)], { merged: [], elsewhere: { open: [ELSEWHERE_PR], merged } }).orders.length, 0,
    "CONTROL: with a second open PR for the row over there it is not released, as for a home one");
  assert.equal(tickWith({ commit: 40, push: 40 }, [claim(600)], { merged: [], elsewhere: { open: [], merged: null } }).orders.length, 0, "unread: no release");
  const homeMerged = [{ number: 2497, headRefName: BRANCH, mergedAt: iso(ago(30)) }];
  assert.equal(tickWith({ commit: 40, push: 40 }, [claim(600)], { merged: homeMerged, elsewhere: { open: [], merged: null } }).orders[0].release!.mergedPr, 2497,
    "and the home list that WAS read still counts when the other one was not");
});

test("#3076 a MERGED release for a pull request in another repository reads `agent-org#38` in the order's prompt, and the number stays a number", () => {
  const { orders } = tickWith({ commit: 40, push: 40 }, [claim(600)], { merged: [], elsewhere: { open: [], merged: MERGED_ELSEWHERE } });
  assert.match(orders[0].prompt, /agent-org#38 merged and the row stayed open/);
  assert.doesNotMatch(orders[0].prompt, BARE(38), "no bare `#38`, which is a pull request of the HOME repository");
  assert.equal(orders[0].release!.mergedPr, 38);
});

test("#3076 CONTROL: a MERGED release for a HOME pull request is byte-identical to today's, with no repository field on it", () => {
  const merged = [{ number: 2497, headRefName: BRANCH, mergedAt: iso(ago(30)) }];
  const { orders } = tickWith({ commit: 40, push: 40 }, [claim(600)], { merged, elsewhere: { open: [], merged: [] } });
  assert.match(orders[0].prompt, /held by worker-7: #2497 merged and the row stayed open\.$/);
  assert.equal("mergedPrRepoKey" in orders[0].release!, false);
  assert.deepEqual(orders[0].release!.mergedPr, 2497);
});

test("#3076 a GONE release with open pull requests names each by its key, a home one as it always was, and `openPrs` stays numbers", () => {
  const elsewhere = { number: 38, headRefName: BRANCH, repoKey: "agent-org", repo: "a11ign/agent-org" };
  const only = goneWith([elsewhere]);
  assert.match(only.prompt, /agent-org#38 is still open/);
  assert.doesNotMatch(only.prompt, BARE(38));
  assert.deepEqual(only.release!.openPrs, [38]);
  const both = goneWith([OPEN_PR, elsewhere]);
  assert.match(both.prompt, /#9, agent-org#38 is still open/, "the home number keeps its bare spelling beside the qualified one");
  assert.deepEqual(both.release!.openPrs, [9, 38]);
  const home = goneWith([OPEN_PR]);
  assert.match(home.prompt, /and #9 is still open/);
  assert.equal("openPrRepoKeys" in home.release!, false, "CONTROL: a home-only release carries no key field, so it is today's order");
});

test("#3076 the release COMMENT wake.ts writes carries the key for a merged and for an open pull request elsewhere, and is today's for a home one", () => {
  const merged = releaseHost();
  performRelease({ ...STALL, why: "merged", mergedPr: 38, mergedPrRepoKey: "agent-org", answer: "product-manager" }, merged.deps);
  assert.match(merged.comment(), /agent-org#38 MERGED and this row stayed open/);
  assert.doesNotMatch(merged.comment(), BARE(38));
  const home = releaseHost();
  performRelease({ ...STALL, why: "merged", mergedPr: 2497, answer: "product-manager" }, home.deps);
  assert.match(home.comment(), /and #2497 MERGED and this row stayed open/);
  const open = releaseHost({ labels: ["in-progress", "session:worker-7"], wasNotReady: true });
  performRelease({ ...STALL, why: "gone", idleMinutes: null, nudgedAt: null, openPrs: [9, 38], openPrRepoKeys: [undefined, "agent-org"], answer: "product-manager" }, open.deps);
  assert.match(open.comment(), /#9, agent-org#38 is OPEN/);
  assert.doesNotMatch(open.comment(), BARE(38));
});

test("#3075 the gate reads the other repositories ONCE, by the scope enumeration's own readers, tagged with the key, and `null` when one was refused", () => {
  const scopes = [{ key: "", code: { repo: "a11ign/a11ign" }, tracker: { repo: "a11ign/a11ign" } }, { key: "agent-org", code: { repo: "a11ign/agent-org" }, tracker: null }];
  const asked: (string | undefined)[] = [];
  const run = (args: string[], repo?: string) => {
    asked.push(repo);
    return args.includes("merged") ? JSON.stringify([{ number: 7, headRefName: "agent/x-1", mergedAt: iso(NOW) }]) : JSON.stringify([{ number: 38, headRefName: BRANCH }]);
  };
  const read = readElsewherePrs(scopes, run as never)!;
  assert.deepEqual(asked, ["a11ign/agent-org", "a11ign/agent-org"], "only the OTHER repository is asked, once per list");
  assert.deepEqual(read.open, [{ number: 38, headRefName: BRANCH, repoKey: "agent-org", repo: "a11ign/agent-org" }]);
  assert.equal(read.merged![0].repoKey, "agent-org");
  assert.equal(readElsewherePrs([scopes[0]], run as never), undefined, "CONTROL: a project with one code repository has no `elsewhere`, and asks nothing");
  const refused = readElsewherePrs(scopes, (() => { throw new Error("HTTP 403"); }) as never)!;
  assert.deepEqual([refused.open, refused.merged], [null, null], "a refusal is `null`, never `[]`");
});

test("#4017 each of the five measured shapes -- an idle holder, a pull request of its own opened under an hour ago, no reviewer yet -- reads `pr-owned`, never a nudge", () => {
  for (const { row, pr, repoKey, ageMin } of NUDGED_WITH_A_PR_OPEN) {
    const shape = holderWith(unreviewedPr(ageMin * MIN, { number: pr, ...(repoKey === undefined ? {} : { repoKey }) }));
    assert.deepEqual(claimReading(shape, IDLE_FOR_N), { kind: "pr-owned" }, `#${row}: ${repoKey ?? "a11ign"}#${pr}, ${ageMin} minutes old`);
  }
});

test("#4017 CONTROLS (age rule withdrawn by agent-org#805): an open pull request of the holder's reads `pr-owned` at ANY age, and only a holder with NO open pull request is nudged", () => {
  const nudged = (facts: Facts) => claimReading(facts, IDLE_FOR_N);
  // agent-org#805: the interval no longer turns a holder's open pull request into a nudge; the age the list carried is not the question
  const stood = nudged(holderWith(unreviewedPr(STALL_INTERVAL_MS)));
  assert.equal(stood.kind, "pr-owned", "agent-org#805: AT the interval the open pull request is still the holder's, and is still never a nudge (was: #2968's 171 minutes read as idle)");
  assert.equal(nudged(holderWith(unreviewedPr(STALL_INTERVAL_MS - 1))).kind, "pr-owned", "one millisecond short of it: pr-owned, as before");
  assert.equal(nudged(holderWith(unreviewedPr(undefined))).kind, "pr-owned", "agent-org#805: an age the list did not carry no longer matters either: the pull request is open");
  assert.equal(nudged(holderWith(unreviewedPr(undefined, { createdAt: "not a date" }))).kind, "pr-owned", "agent-org#805: nor one that does not parse");
  const none = nudged(holderWith(null));
  assert.deepEqual([none.kind, (none as { idle?: boolean }).idle], ["nudge", true], "CONTROL: NO open pull request and no wait is nudged, as before");
  const oldAndNew = nudged({ ...holderWith(unreviewedPr(STALL_INTERVAL_MS + MIN)), openPrs: 2,
    ownPrs: [unreviewedPr(STALL_INTERVAL_MS + MIN), unreviewedPr(10 * MIN, { number: 10 })] } as Facts);
  assert.equal(oldAndNew.kind, "pr-owned", "a holder that opened a second pull request ten minutes ago has just MOVED");
});

test("#4017 the tick: an open pull request of an idle holder sends nothing while the state directory cannot be read, young or aged past the interval; with NO pull request the idle nudge IS sent", () => {
  // #460 reversed the grace for a gate that CAN read declarations (below): `/state/worker-state` being a FILE is the "could not ask" case, where the older rules stay.
  const unreadable = mkdtempSync(join(tmpdir(), "claim-stalled-unreadable-"));
  writeFileSync(join(unreadable, WORKER_STATE_DIR), "a file where the directory should be");
  try {
    const memory = () => ({ 2407: { session: "worker-7", idleSince: ago(50) } });
    const young = tickWith({}, [claim(600)], { agents: IDLE_HOLDER, memory: memory(), stateDir: unreadable, prs: [{ ...OPEN_PR, createdAt: iso(ago(54)) }] });
    assert.deepEqual(young.orders, [], "a pull request opened 54 minutes ago is the review the org owes, not the holder stalling");
    // agent-org#805: a minute past the interval the open pull request is still the holder's, so still no order
    const aged = tickWith({}, [claim(600)], { agents: IDLE_HOLDER, memory: memory(), stateDir: unreadable, prs: [{ ...OPEN_PR, createdAt: iso(ago(N_MIN + 1)) }] });
    assert.deepEqual(aged.orders, [], "agent-org#805: a minute past the interval, the open pull request is still never a nudge");
    const none = tickWith({}, [claim(600)], { agents: IDLE_HOLDER, memory: memory(), stateDir: unreadable });
    assert.equal(none.orders.length, 1, "CONTROL: the same fixture with NO pull request still reaches the holder");
    assert.match(none.orders[0].prompt, /NOTHING ON IT HAS MOVED/, "with no pull request the clock's order is the one that reaches it");
  } finally {
    rmSync(unreadable, { recursive: true, force: true });
  }
});

test("#460 the tick (declarations no longer decide an open pull request, agent-org#805): an idle holder with an open pull request is never nudged, declared or not; with no pull request, nothing declared is nudged", () => {
  const memory = () => ({ 2407: { session: "worker-7", idleSince: ago(50) } });
  const young = [{ ...OPEN_PR, createdAt: iso(ago(54)) }];
  const declared = (declaration: Omit<Declaration, "session" | "at">) => {
    const dir = mkdtempSync(join(tmpdir(), "claim-stalled-declared-"));
    writeDeclaration(`${dir}/${WORKER_STATE_DIR}`, { session: "worker-7", at: ago(30), ...declaration });
    return dir;
  };
  const waiting = declared({ state: "waiting-review", pr: { number: 9 } });
  const other = declared({ state: "waiting-review", pr: { number: 10 } });
  try {
    // agent-org#805: the open pull request is the holder's whatever it declared, so none of these is nudged
    const none = tickWith({}, [claim(600)], { agents: IDLE_HOLDER, memory: memory(), prs: young });
    assert.deepEqual(none.orders, [], "agent-org#805: nothing declared, and the 54-minute-old pull request is still never a nudge");
    assert.deepEqual(tickWith({}, [claim(600)], { agents: IDLE_HOLDER, memory: memory(), prs: young, stateDir: waiting }).orders, [], "declared for #9, which is open and awaiting review: no nudge");
    assert.deepEqual(tickWith({}, [claim(600)], { agents: IDLE_HOLDER, memory: memory(), prs: young, stateDir: other }).orders, [], "agent-org#805: a declaration naming another pull request does not make this one a nudge either");
    const noPr = tickWith({}, [claim(600)], { agents: IDLE_HOLDER, memory: memory() });
    assert.equal(noPr.orders.length, 1, "CONTROL: with NO open pull request, the holder is nudged");
    assert.match(noPr.orders[0].prompt, /NOTHING ON IT HAS MOVED/);
  } finally {
    rmSync(waiting, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});
