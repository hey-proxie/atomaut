/**
 * `packages/agent-org/src/worktree/carry-branch.ts` — #656, ceo's own mechanism: a detached worktree merges `origin/main` into
 * a branch and pushes, without ever checking that branch NAME out locally, so it cannot collide with
 * wherever its owner already has it. See that file's own header for the incident (#614) and the
 * three limits ceo stated as the point rather than caveats.
 *
 * Every decision of the carry is asked of the in-memory git, in a three-actor topology (`origin`, a `primary` checkout, and an `owner` linked worktree holding
 * the branch), which `claim-git.e2e.test.ts` and `claim-git-history.e2e.test.ts` hold to real git. `carry-branch.e2e.test.ts` demonstrates it against a real
 * held branch, as #656's own acceptance text asks.
 * No test here reaches the gh spawn in `noteCarryOnPr`, since the acceptance classifier charges this whole file for a token.
 * The tree-wide guard population is declared here, never inferred from source text.
 * `carryBranch` writes the host's worktree-removal log, so that log is pointed at a scratch directory before any test runs.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { declareTreeWideGuard } from "@hey-proxie/toolchain/lib/tree-wide-guard";

import { present } from "../../lib/present.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";
import { branchCheckedOutLocally } from "../../worktree/carry-branch.ts";
import { carryBranch } from "../../worktree/carry-branch/detached-carry.ts";
import { REMOVAL_LOG_ENV } from "../../worktree/worktree-removal.ts";
import type { CarriedDiffstat, CarryRefusal, CommitSpec, GitCall, GitOptions, RemovalLineWithDisk, StampCall } from "./carry-branch.types.ts";

process.env[REMOVAL_LOG_ENV] = join(temporaryDirectoryForFile("carry-removal-log-"), "worktree-removals");

declareTreeWideGuard();

/**
 * #716: `origin`, a `primary` checkout of it, and an `owner` LINKED WORKTREE off `primary` holding `agent/<branch>` checked out, the actual shape that made
 * `git worktree add` refuse for the dispatcher on #614. Built anew for every test, so test order can never matter.
 */
function buildTopology() {
  const parent = tmpdir();
  const root = realpathSync(mkdtempSync(join(parent, "carry-branch-topo-")));
  const primary = join(root, "primary");
  const owner = join(root, "owner");
  const branch = "agent/held-branch-test";
  const memory = memoryClaimGit();
  memory.clone(primary, { "README.md": "primary\n" });
  const origin = memory.remote(primary);
  const mainSha = present(origin.head("main"), "the head commit of main on the origin");
  const git = (cwd: string, ...arguments_: string[]): string => memory.git(cwd, ...arguments_);
  git(primary, "checkout", "-q", "-b", branch);
  commit(git, { cwd: primary, path: "owner-work.txt", content: "the owner's own work\n", message: "start the branch" });
  git(primary, "push", "-q", "-u", "origin", branch);
  const branchSha = present(origin.head(branch), "the head commit of the branch on the origin");
  git(primary, "checkout", "-q", "main");
  git(primary, "worktree", "add", "-q", owner, branch);
  const run = (command: string, arguments_: string[], options: GitOptions = {}): string => memory.run(present(options.cwd, "the working folder given in the git options"))(command, arguments_);
  return { root, primary, owner, branch, mainSha, branchSha, origin, git, run };
}

function commit(git: GitCall, { cwd, path, content, message }: CommitSpec): void {
  writeFileSync(join(cwd, path), content);
  git(cwd, "add", path);
  git(cwd, "commit", "-q", "-m", message);
}

/** `origin/main` moves on by one file, as the primary checkout pushes it. Takes `git`, `primary`. */
function mainMovesOn({ git, primary }: Topology): void {
  commit(git, { cwd: primary, path: "main-moved-on.txt", content: "main advanced\n", message: "main moves on" });
  git(primary, "push", "-q", "origin", "main");
}

/** The files `origin`'s `branch` holds, read through a tree of its own. Takes `git`, `primary`, `root`. */
function filesOnOrigin({ git, primary, root }: Topology, branch: string): string[] {
  const check = join(root, "verify");
  git(primary, "fetch", "-q", "origin");
  git(primary, "worktree", "add", "--detach", check, `origin/${branch}`);
  return readdirSync(check);
}

type Topology = ReturnType<typeof buildTopology>;

function assertCarryStampedOnce(topo: Topology, workDirectory: string): void {
  const seen: StampCall[] = [];
  const result = carryBranch(topo.primary, topo.branch,
    { run: topo.run, workDir: workDirectory, stamp: (directory: string, session: string) => { seen.push({ directory, session }); } });
  assert.equal(result.carried, true, `expected the carry to succeed; got: ${JSON.stringify(result)}`);
  assert.deepEqual(seen.map((s) => s.directory), [workDirectory],
    "the carry must stamp the tree it created, exactly once -- and the injected stamper is what "
    + "makes this an assertion about the CALL rather than about a file this test wrote itself");
  assert.ok(seen[0].session.length > 0,
    "a stamp with an empty session would read as UNSTAMPED, which is the one answer the writer must "
    + "never produce");
}

/** The topology of the test in hand: built before each test, and removed after it. */
const fixture: Partial<Record<"topo", Topology>> = {};
const topoOf = (): Topology => present(fixture.topo, "the topology built for the test in hand");
beforeEach(() => { fixture.topo = buildTopology(); });
afterEach(() => { rmSync(topoOf().root, { recursive: true, force: true }); });

test("branchCheckedOutLocally: true for a branch genuinely held in a linked worktree", () => {
  assert.equal(branchCheckedOutLocally(topoOf().branch, topoOf().primary, { run: topoOf().run }), true);
});

test("branchCheckedOutLocally: false for a branch nothing has checked out", () => {
  assert.equal(branchCheckedOutLocally("agent/nothing-holds-this", topoOf().primary, { run: topoOf().run }), false);
});

test("#656 ACCEPTANCE: carryBranch succeeds against a REAL held branch -- no collision, because the "
  + "carry never checks the branch out by NAME", () => {
  const { primary, branch, run } = topoOf();
  mainMovesOn(topoOf());
  const result = carryBranch(primary, branch, { run });
  assert.equal(result.carried, true, `expected the carry to succeed; got: ${JSON.stringify(result)}`);
  assert.match((result as CarriedDiffstat).diffstat, /main-moved-on\.txt/,
    "the diffstat must name what origin/main actually contributed, not just report a clean exit -- "
    + "#232's own lesson: a clean exit can still have dropped what mattered");

  const files = filesOnOrigin(topoOf(), branch);
  assert.ok(files.includes("owner-work.txt"), "the owner's own work must survive the carry");
  assert.ok(files.includes("main-moved-on.txt"), "origin/main's contribution must be present after the carry");
});

test("#656: THE ORDINARY CASE IS UNTOUCHED -- the owner's own linked worktree is unaffected by a carry, "
  + "still checked out on the branch, nothing about it disturbed", () => {
  const { primary, owner, branch, git, run } = topoOf();
  mainMovesOn(topoOf());

  const before = git(owner, "rev-parse", "HEAD").trim();
  const result = carryBranch(primary, branch, { run });
  assert.equal(result.carried, true);

  assert.equal(git(owner, "symbolic-ref", "--short", "HEAD").trim(), branch);
  assert.equal(git(owner, "rev-parse", "HEAD").trim(), before,
    "the owner's own checkout must not move -- a carry updates the REMOTE ref, never a live worktree");
  assert.equal(git(owner, "status", "--porcelain").trim(), "", "the owner's working tree stays clean");
});

test("#656 MUTATION: the ref-lock is READ, never forced past -- a push that lands from elsewhere while "
  + "the carry is in flight is a REFUSAL, not overridden", () => {
  const { primary, branch, origin, run } = topoOf();
  origin.commit(branch, { "rival-push.txt": "a concurrent push\n" }, { message: "the owner's own concurrent push" });

  const result = carryBranch(primary, branch, { run });
  assert.equal(result.carried, false, "a stale carry must be refused, never forced through");
  assert.match((result as CarryRefusal).reason, /push refused|ref-lock/i);

  assert.ok(filesOnOrigin(topoOf(), branch).includes("rival-push.txt"), "a force-past carry would have overwritten this; its survival IS the proof");
});

test("carryBranch cleans up its own throwaway detached worktree after a successful carry", () => {
  const { primary, branch, git, run } = topoOf();
  const before = git(primary, "worktree", "list", "--porcelain");
  const result = carryBranch(primary, branch, { run });
  assert.equal(result.carried, true);
  const after = git(primary, "worktree", "list", "--porcelain");
  assert.equal(after.split("worktree ").length, before.split("worktree ").length,
    `a carry must not leave its own temp worktree registered. before:\n${before}\nafter:\n${after}`);
});

test("#2827 (done-when 1, 2): the carry's scratch removal WRITES THE REMOVAL LOG -- `removing` while the tree still exists, "
  + "`removed` once it is gone, naming the path, the caller and the reason", () => {
  const { primary, branch, run } = topoOf();
  const lines: RemovalLineWithDisk[] = [];
  const result = carryBranch(primary, branch, { run, record: (line) => { lines.push({ ...line, onDisk: existsSync(line.path) }); } });
  assert.equal(result.carried, true);
  assert.deepEqual(lines.map((line) => [line.event, line.onDisk]), [["removing", true], ["removed", false]],
    "the line is written BEFORE the delete, so the tree is still there; the outcome after, so it is not");
  assert.equal(new Set(lines.map((line) => line.path)).size, 1, "both lines name the one scratch tree");
  assert.match(lines[0].path, /carry-branch-/);
  assert.equal(lines[0].caller, "carry-branch.ts carryBranch");
  assert.match(lines[0].reason, /throwaway detached worktree/);
});

test("#2827 (done-when 1): a LOG THAT CANNOT BE WRITTEN leaves the scratch tree in place and does NOT change the carry's "
  + "result -- a delete nobody can see is refused, and a throw in the `finally` would replace what the carry returned", () => {
  const { primary, branch, git, run } = topoOf();
  let scratch = "";
  const result = carryBranch(primary, branch, { run, record: (line) => { scratch = line.path; throw new Error("ENOSPC: no space left on device"); } });
  try {
    assert.equal(result.carried, true, "the carry's own verdict survives the log failing");
    assert.equal(existsSync(scratch), true, "the tree was NOT removed, because its removal could not be recorded");
  } finally {
    git(primary, "worktree", "remove", "--force", scratch);
  }
});

test("#2827 (done-when 2): with NO seam, the default writes the line to the real log file `A11Y_WORKTREE_REMOVAL_LOG` names", () => {
  const log = process.env[REMOVAL_LOG_ENV] as string;
  const before = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").length : 0;
  assert.equal(carryBranch(topoOf().primary, topoOf().branch, { run: topoOf().run }).carried, true);
  const written = readFileSync(log, "utf8").trim().split("\n").slice(before).map((line) => JSON.parse(line));
  assert.deepEqual(written.map((line) => [line.event, line.caller]),
    [["removing", "carry-branch.ts carryBranch"], ["removed", "carry-branch.ts carryBranch"]]);
});

test("#716 ACCEPTANCE: the shared fixture is genuinely reset between tests -- state from an earlier "
  + "mutating test (main advanced, a branch pushed, a carry's own push) does not leak into this one", () => {
  const remoteMain = topoOf().origin.head("main");
  assert.equal(remoteMain, topoOf().mainSha, "origin/main must be back at its pristine tip, not an earlier "
    + "test's \"main advanced\" commit");
  const remoteBranch = topoOf().origin.head(topoOf().branch);
  assert.equal(remoteBranch, topoOf().branchSha, "origin/<branch> must be back at its pristine tip, not an "
    + "earlier carry's push");
});

test("#1128: the carry STAMPS the worktree it creates, because a failed cleanup leaves an unowned tree",
  () => {
    const workDirectory = mkdtempSync(join(tmpdir(), "carry-branch-stamped-"));
    try {
      assertCarryStampedOnce(topoOf(), workDirectory);
    } finally {
      rmSync(workDirectory, { recursive: true, force: true });
    }
  });

test("a merge of origin/main that conflicts is not carried, and the branch on origin stays where it was", () => {
  const { primary, branch, branchSha, origin, run } = topoOf();
  origin.commit("main", { "owner-work.txt": "main's own version\n" }, { message: "main takes the same file" });
  const result = carryBranch(primary, branch, { run });
  assert.equal(result.carried, false);
  assert.match((result as CarryRefusal).reason, /^merge failed -- /);
  assert.equal(origin.head(branch), branchSha);
});
