// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `pruneWorktrees` here is handed its own `claim` and `rowsClosed`, and the run of the command's policy uses trees whose names carry no row number, so no `gh` is spawned.
/**
 * Every tree is a folder of a primary held in memory (`worktree-git-memory.ts`), so no program starts and none of them can reach this checkout.
 * The host is named before the `await import` lines run, because the tool's modules resolve their project when imported; a host the caller named is kept.
 * Every removal writes a line to a log, and the fixtures point that log at the disposable base, so no fixture writes the host's log.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryRepository, type MemoryRepository } from "../../prune-worktrees/worktree-git-memory.ts";

const temporaryRoot = tmpdir();
const BASE = realpathSync(mkdtempSync(join(temporaryRoot, "prune-closed-row-")));
after(() => { rmSync(BASE, { recursive: true, force: true }); });

/** The smallest declaration the tool's modules read at import: a project of nobody's, so nothing here is a11ign's. */
const DECLARATION = {
  schema: 1,
  tracker: [{ key: "", repo: "acme/widgets", board: { owner: "acme", number: 1 } }],
  code: [{ key: "", repo: "acme/widgets" }],
  units: { prefix: "acme-", boardReportWorkflow: "board.yml", own: [] },
  vocabulary: {
    labels: { backlog: "backlog", needsChairman: "needs:chairman", outOfRelease: "out-of-release", blocked: "blocked" },
    prefixes: { lane: "lane:", session: "session:", answer: "answer:" },
    milestones: { roadToVersionOne: "Road to one", outOfRelease: "Out of release" },
    lanesFile: "lanes.json",
    templateFields: { acceptance: "Acceptance", closes: "Closes", fleet: "Fleet" },
    fleetQuestion: "Does it need the fleet?",
    resources: [],
  },
};

/** A host file naming that project, made here so no run of this file depends on the layout it sits in or on a variable the caller exported. */
const HOST = (() => {
  const project = join(BASE, "project");
  mkdirSync(join(project, ".agent-org"), { recursive: true });
  writeFileSync(join(project, ".agent-org", "project.json"), JSON.stringify(DECLARATION));
  const host = join(BASE, "host.json");
  writeFileSync(host, JSON.stringify({ schema: 1, primary: "p", projects: [{ id: "p", checkout: project }] }));
  return host;
})();
if (!process.env.ATOMAUT_HOST) process.env.ATOMAUT_HOST = HOST;
const prune = await import("../../prune-worktrees-program.ts");
const { formatAppliedReport, pruneAndReport, CLOSED_ROW_RELEASE_AGE_MS, ACTIVITY_WINDOW_MS, MAX_REMOVALS_PER_RUN, PAUSE_BETWEEN_REMOVALS_MS } = prune;
const { stampWorktree } = await import("../../worktree/worktree-owner-program.ts");
const { REMOVAL_LOG_ENV } = await import("../../worktree/worktree-removal.ts");

process.env[REMOVAL_LOG_ENV] = join(BASE, "worktree-removals");

/**
 * The prune of `primary` with `dependencies`, asked of its stand-in.
 * @param primary the stand-in repository whose worktrees are pruned
 * @param dependencies the prune's other options, given to it with the stand-in's git
 */
const pruneWorktrees = (primary: MemoryRepository, dependencies: NonNullable<Parameters<typeof prune.pruneWorktrees>[1]>) => prune.pruneWorktrees(primary.root, { git: primary.git, ...dependencies });
const NOBODY_CLAIMS = () => ({ refused: false as const });
const CLOSED = () => ({ closed: true as const });
const OPEN = () => ({ closed: false as const, reason: "row is open, so the stamp is not stale (stub)" });
const NEVER_ASKED = () => { assert.fail("the row must not be read for a tree that cannot be removed anyway"); };

/** Every fixture was built moments ago, so "idle past the release age" is a `now` that far ahead, standing in for time passing. */
const IDLE_PAST_AGE = () => Date.now() + CLOSED_ROW_RELEASE_AGE_MS + 60_000;
/** Past the ten-minute command window and well inside the release age. */
const QUIET_BUT_NOT_LONG = () => Date.now() + ACTIVITY_WINDOW_MS + 60_000;

/**
 * A fresh primary checkout with one held tree under `name`: the arrange every case below starts from.
 * @param name the held tree's directory and branch name
 */
function primaryWithHeld(name: string) {
  const primary = buildPrimary();
  const tree = heldTree(primary, name);
  return { primary, tree };
}

/**
 * A tree a session CLAIMED and delivered nothing from: branched at main's tip, stamped, merged, clean -- HELD by `heldByOwner`.
 * @param primary the primary checkout
 * @param name the tree's directory and branch name
 * @param options the tree's options
 * @param options.stamped whether the owner stamps the tree as its own, yes by default
 */
function heldTree(primary: MemoryRepository, name: string, { stamped = true } = {}) {
  const path = primary.addTree(name, { branch: `agent/${name}` });
  if (stamped) stampWorktree(path, "worker-gone");
  return path;
}

/** A primary with `origin/main` at its one commit; its `.gitignore` is the real one's, so a stamp does not make a tree read dirty. */
const buildPrimary = () => memoryRepository();

test("#3850: a HELD tree whose row is closed, clean, nothing unpushed and idle past the age is REMOVED", () => {
  const { primary, tree } = primaryWithHeld("wt-3001");
  const report = pruneWorktrees(primary, { now: IDLE_PAST_AGE(), claim: NOBODY_CLAIMS, rowsClosed: CLOSED });
  assert.deepEqual(report.removed.map((r) => r.path), [tree]);
  assert.deepEqual(report.held, []);
  assert.ok(!existsSync(tree), "the released tree must really be gone");
});

test("#3850 NEGATIVE 1/3: the same tree with its row OPEN is still refused, and the reason names the row", () => {
  const { primary, tree } = primaryWithHeld("wt-3002");
  const report = pruneWorktrees(primary, { now: IDLE_PAST_AGE(), claim: NOBODY_CLAIMS, rowsClosed: OPEN });
  assert.deepEqual(report.held.map((r) => r.path), [tree]);
  assert.match(report.held[0].reason, /row is open/);
  assert.match(report.held[0].reason, /stamped worker-gone/, "the owner's own reason must survive beside the row's");
  assert.ok(existsSync(tree));
});

test("#3850 NEGATIVE 2/3: the same tree DIRTY is refused, and the row is never read for it", () => {
  const { primary, tree } = primaryWithHeld("wt-3003");
  primary.write(tree, "wip.txt", "not committed\n");
  const report = pruneWorktrees(primary, { now: IDLE_PAST_AGE(), claim: NOBODY_CLAIMS, rowsClosed: NEVER_ASKED });
  assert.deepEqual(report.dirty.map((r) => r.path), [tree]);
  assert.deepEqual(report.removed, []);
  assert.ok(existsSync(join(tree, "wip.txt")));
});

test("#3850 NEGATIVE 3/3: the same tree with an UNPUSHED commit is refused, and the row is never read for it", () => {
  const { primary, tree } = primaryWithHeld("wt-3004");
  primary.write(tree, "work.txt", "real work\n");
  primary.commit(tree);
  const report = pruneWorktrees(primary, { now: IDLE_PAST_AGE(), claim: NOBODY_CLAIMS, rowsClosed: NEVER_ASKED });
  assert.deepEqual(report.dirty.map((r) => r.path), [tree]);
  assert.deepEqual(report.removed, []);
  assert.ok(existsSync(tree));
});

test("#3850: a closed row does NOT release a tree that git touched inside the age -- and the row is not read for it", () => {
  const { primary, tree } = primaryWithHeld("wt-3005");
  const report = pruneWorktrees(primary, { now: QUIET_BUT_NOT_LONG(), claim: NOBODY_CLAIMS, rowsClosed: NEVER_ASKED });
  assert.deepEqual(report.held.map((r) => r.path), [tree]);
  assert.ok(existsSync(tree));
});

test("#3850: a tree the owner does not hold is removed WITHOUT reading its row (the release is for held trees only)", () => {
  const primary = buildPrimary();
  const tree = heldTree(primary, "wt-3006", { stamped: false });
  const report = pruneWorktrees(primary, { now: IDLE_PAST_AGE(), claim: NOBODY_CLAIMS, rowsClosed: NEVER_ASKED });
  assert.deepEqual(report.removed.map((r) => r.path), [tree]);
});

test("#3850: a run over 3N removable trees removes N, says how many remain, and the next runs drain the rest", () => {
  const primary = buildPrimary();
  const perRun = 2;
  const trees = ["wt-3011", "wt-3012", "wt-3013", "wt-3014", "wt-3015", "wt-3016"].map((name) => heldTree(primary, name));
  const run = () => pruneWorktrees(primary,
    { now: IDLE_PAST_AGE(), claim: NOBODY_CLAIMS, rowsClosed: CLOSED, maxRemovals: perRun, pause: () => {} });

  const first = run();
  assert.equal(first.removed.length, perRun, "N removed");
  assert.equal(first.unexamined, trees.length - perRun, "and the report counts the rest");
  assert.match(formatAppliedReport(first), new RegExp(String.raw`${trees.length - perRun} worktree\(s\) not examined`));
  assert.equal(trees.filter(existsSync).length, trees.length - perRun, "on disk, exactly N are gone");

  assert.equal(run().removed.length, perRun);
  const last = run();
  assert.equal(last.removed.length, perRun);
  assert.equal(last.unexamined, 0, "the third run reaches the end of the list");
  assert.deepEqual(trees.filter(existsSync), []);
  assert.ok(!formatAppliedReport(last).includes("not examined"), "a run that reached the end says nothing about a limit");
});

test("#3850: the pause comes between removals, not before the first or after the last", () => {
  const primary = buildPrimary();
  for (const name of ["wt-3021", "wt-3022", "wt-3023"]) heldTree(primary, name);
  const waited: number[] = [];
  pruneWorktrees(primary, { now: IDLE_PAST_AGE(), claim: NOBODY_CLAIMS, rowsClosed: CLOSED, pauseMs: 7, pause: (ms: number) => { waited.push(ms); } });
  assert.deepEqual(waited, [7, 7], "three removals have two gaps");
});

test("#3850: a DRY run never waits, and counts the limit the way a real run does", () => {
  const primary = buildPrimary();
  for (const name of ["wt-3031", "wt-3032", "wt-3033"]) heldTree(primary, name);
  const report = pruneWorktrees(primary, {
    now: IDLE_PAST_AGE(), dryRun: true, claim: NOBODY_CLAIMS, rowsClosed: CLOSED, maxRemovals: 2,
    pause: () => { assert.fail("a listing removes nothing, so it has nothing to space out"); },
  });
  assert.equal(report.removed.length, 2);
  assert.equal(report.unexamined, 1);
});

/**
 * Letters, not digits: a branch ending in a number names a row, and a row is read over `gh`, which this file never spawns.
 * @param count how many names to make
 */
const letterNames = (count: number) => Array.from({ length: count }, (_, i) => `wt-tree-${String.fromCodePoint(97 + i)}`);

/** Puts the private git directory of `tree`, a tree of `primary`, two activity windows in the past: the run of the command takes no clock. */
function ageTreeOutOfActivity(primary: MemoryRepository, tree: string): void {
  const old = new Date(Date.now() - 2 * ACTIVITY_WINDOW_MS);
  for (const file of ["index", "HEAD", "logs/HEAD"]) utimesSync(join(primary.git.gitDirOf(tree), file), old, old);
}

test("#3850: THE CLI is the run -- `--apply` removes MAX_REMOVALS_PER_RUN, pauses between them, and reports the rest", async () => {
  const primary = buildPrimary();
  const names = letterNames(MAX_REMOVALS_PER_RUN + 1);
  const trees = names.map((name) => heldTree(primary, name, { stamped: false }));
  for (const tree of trees) ageTreeOutOfActivity(primary, tree);
  const written: string[] = [];
  const waits: number[] = [];
  await pruneAndReport(primary.root, { dryRun: false, git: primary.git, write: (text) => { written.push(text); }, pause: (ms) => { waits.push(ms); } });
  const stdout = written.join("");
  assert.match(stdout, new RegExp(String.raw`^removed ${MAX_REMOVALS_PER_RUN} worktree\(s\):`));
  assert.match(stdout, /1 worktree\(s\) not examined/);
  assert.equal(trees.filter(existsSync).length, 1, "exactly one tree is left for the next run");
  assert.deepEqual(waits, Array.from({ length: MAX_REMOVALS_PER_RUN - 1 }, () => PAUSE_BETWEEN_REMOVALS_MS), "a full pause between every two removals, and none before the first");
});

test("the pause between two removals is a real wait when nobody replaces it", () => {
  const primary = buildPrimary();
  const trees = letterNames(2).map((name) => heldTree(primary, name, { stamped: false }));
  for (const tree of trees) ageTreeOutOfActivity(primary, tree);
  const started = performance.now();
  const report = pruneWorktrees(primary, { claim: NOBODY_CLAIMS, pauseMs: 30 });
  assert.equal(report.removed.length, 2);
  assert.ok(performance.now() - started >= 29, "two removals wait once");
});
