// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the claim records are the fake code host's rows; `git` is the in-memory one (`claim-git.e2e.test.ts` holds it to real git); nothing here reaches `gh` or the network (a11ign/agent-org#1285)
/**
 * a11ign/agent-org#1285: A ROW'S OWN PUSHED BRANCH IS ADOPTED, NOT REFUSED, AFTER THE GATE RELEASED ITS CLAIM. A claim that met an existing
 * local branch of the row refused it, reading only the NEWEST claim record -- a release names no branch -- so the row's own work could never
 * be picked up again. What is pinned, each over the in-memory git and its `worktree add`, with `gh` answering a fixture list
 * of claim records:
 *   - ADOPTION: a local branch an earlier record names, after a release, is checked out in the new tree with its commits kept;
 *   - ADOPTION: a branch carrying this row's number that origin holds is adopted the same way;
 *   - REFUSAL: another row's branch is refused by name, with the remedy for that shape, and no tree is made;
 *   - REFUSAL: a local-only branch of this row that no record names is refused, with the push remedy;
 *   - REFUSAL: a branch a tree already stands on is refused even when it is this row's own;
 *   - a claim that LOSES after an adoption removes its tree and KEEPS the branch, whose commits no remote may hold.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { testEach } from "../../lib/test-each.ts";
import { claimRecordComment } from "../../row-claim-program.ts";
import { REPO } from "../../project/project-identity.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { claimWithWorktree } from "../../row-claim-program.ts";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";
import type { ClaimTreeDependencies } from "../../row-claim.types.ts";
import type { BranchSeed, ClaimInOptions, ClaimReason, Refusal, ScratchAct } from "./row-claim-existing-branch.types.ts";

const ROW = 1285;
const SESSION = "worker-agent-org-1285";
const OWN = "agent/a-row-s-own-agent-org-1285";
const OTHER_ROW = "agent/a-branch-of-another-row-agent-org-999";

const memory = memoryClaimGit();
const git = memory.git;

/**
 * A local branch one commit ahead of origin/main, pushed to origin when `push` says so; the checkout is left on main.
 * @param fx the scratch repository from `repository()`
 * @param name the branch to create
 * @param options what the branch is made with
 * @param options.push whether the branch is pushed to origin
 */
function seedBranch(fx: ReturnType<typeof repository>, name: string, { push }: BranchSeed): string {
  git(fx.checkout, "checkout", "--quiet", "-b", name);
  writeFileSync(resolve(fx.checkout, "work.txt"), `work on ${name}\n`);
  git(fx.checkout, "add", "work.txt");
  git(fx.checkout, "commit", "--quiet", "-m", `work on ${name}`);
  const tip = git(fx.checkout, "rev-parse", "HEAD").trim();
  if (push) git(fx.checkout, "push", "--quiet", "origin", name);
  git(fx.checkout, "checkout", "--quiet", "main");
  return tip;
}

/** A checkout with an origin holding `main`, and a tree path beside it that the claim may create. */
function repository() {
  const directory = mkdtempSync(resolve(tmpdir(), "row-claim-existing-"));
  const checkout = resolve(directory, "checkout");
  memory.clone(checkout, { "package.json": "{\"name\":\"probe\",\"version\":\"0.0.0\"}\n" });
  return { dir: directory, checkout, tree: resolve(directory, "wt-1285") };
}

afterEach(() => forgetActivation());

/**
 * Claims row 1285 in `fx`'s checkout on `branch`; `order` records each call that would write.
 * @param fx the scratch repository from `repository()`
 * @param options what the claim is made with
 * @param options.branch the branch the new tree is put on
 * @param options.records the claim records the fake code host holds, oldest first
 * @param options.order collects `claim` each time the claim is asked
 * @param options.lose makes the claim lose, so the tree is removed and the branch kept
 */
function claimIn(fx: ReturnType<typeof repository>, { branch, records, order = [] as string[], lose = false }: ClaimInOptions) {
  const claim = ((_n: number, _s: string, dependencies: ClaimTreeDependencies) => {
    order.push("claim");
    return lose ? { claimed: false, reason: "another session took the row" } : { claimed: true, statusMoved: true, seen: dependencies.worktree };
  }) as never;
  return claimWithWorktree(ROW, SESSION, {
    branch, worktree: fx.tree, clone: fx.checkout, claim, run: runWith(records),
    exists: () => false, stamp: () => {}, exec: () => "",
  });
}

/**
 * The `git` of the scratch checkout, and the fake code host holding the claim records in `records`, oldest first, as the comments of the rows the branch names (A11-160, step 7: the comments are read
 * through the code host). The branch, the worktree and the origin are the in-memory git's.
 */
function runWith(records: string[]) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  for (const number of [ROW, 999]) {
    host.rowsWorld.rows.set(number, fakeRow(host.rowsWorld, number, { comments: records.map((body, id) => ({ id: id + 1, body, createdAt: "2026-10-04T10:00:00Z" })) }));
  }
  substituteCodeHost(host);
  return guardedRun;
}

/**
 * The run a claim makes in the scratch checkout, which refuses `gh`, since GitHub is the code host's.
 * @param command the program the claim runs
 * @param arguments_ the arguments it runs the program with
 */
function guardedRun(command: string, arguments_: string[]): string {
  if (command === "gh") throw new Error("a claim reached `gh` through its run: GitHub is the code host's");
  return memory.run(process.cwd())(command, arguments_);
}

const claimedRecord = () => claimRecordComment({ session: "worker-agent-org-1285", branch: OWN, worktree: "../wt-1285" });
const releasedRecord = () => claimRecordComment({ session: "worker-agent-org-1285", released: true });

const REFUSALS: Refusal[] = [
  {
    name: "another row's branch, which no record names",
    seed: (fx) => seedBranch(fx, OTHER_ROW, { push: true }),
    branch: OTHER_ROW,
    records: [claimedRecord(), releasedRecord()],
    reasons: [{ pattern: /ALREADY EXISTS locally/ }, { pattern: /row #999's newest claim record does not name this branch/, message: "the refusal names the other row" }],
  },
  {
    name: "a local-only branch of this row that no record names, and the remedy is the push",
    seed: (fx) => seedBranch(fx, OWN, { push: false }),
    branch: OWN,
    records: [],
    reasons: [{ pattern: /ALREADY EXISTS locally/ }, { pattern: new RegExp(`git push origin ${OWN}`), message: "the remedy is the push" }],
  },
  {
    name: "a branch a tree already stands on, even when it is this row's own work",
    seed: (fx) => {
      seedBranch(fx, OWN, { push: true });
      git(fx.checkout, "worktree", "add", "--quiet", resolve(fx.dir, "wt-standing"), OWN);
    },
    branch: OWN,
    records: [claimedRecord(), releasedRecord()],
    reasons: [{ pattern: /held by the worktree/ }],
  },
];

/**
 * Runs `act` in a fresh scratch repository, which is removed afterwards even when `act` throws.
 * @param act the steps of one test, given the repository
 */
function inScratchRepository(act: ScratchAct): void {
  const fx = repository();
  try { act(fx); } finally { rmSync(fx.dir, { recursive: true, force: true }); }
}

test("ADOPTION: a branch an earlier record names, after the gate released the claim, is checked out in the new tree with its commits", () => inScratchRepository((fx) => {
  const tip = seedBranch(fx, OWN, { push: false });
  const order: string[] = [];
  const result = claimIn(fx, { branch: OWN, records: [claimedRecord(), releasedRecord()], order });
  assert.equal(result.claimed, true, `the row's own branch is adopted, not refused: ${JSON.stringify(result)}`);
  assert.deepEqual(order, ["claim"], "the claim is asked");
  assert.equal(git(fx.tree, "rev-parse", "--abbrev-ref", "HEAD").trim(), OWN, "the new tree is on the row's own branch");
  assert.equal(git(fx.tree, "rev-parse", "HEAD").trim(), tip, "the branch's commits are kept, not recreated from origin/main");
}));

test("ADOPTION: a branch carrying this row's number that origin holds is adopted the same way, with no record naming it", () => inScratchRepository((fx) => {
  const tip = seedBranch(fx, OWN, { push: true });
  const result = claimIn(fx, { branch: OWN, records: [] });
  assert.equal(result.claimed, true, `a pushed branch of this row is adopted: ${JSON.stringify(result)}`);
  assert.equal(git(fx.tree, "rev-parse", "HEAD").trim(), tip, "the pushed branch's commits are checked out");
}));

testEach("REFUSAL: another row's branch is refused by name, with the remedy for that shape, and no tree or claim is made", REFUSALS, (scenario) => inScratchRepository((fx) => {
  scenario.seed(fx);
  const order: string[] = [];
  const result = claimIn(fx, { branch: scenario.branch, records: scenario.records, order });
  assert.equal(result.claimed, false);
  if (result.claimed) return;
  for (const { pattern, message } of scenario.reasons) assert.match(result.reason, pattern, message);
  assert.equal(existsSync(fx.tree), false, "no tree is made");
  assert.deepEqual(order, [], "the claim is never asked");
}));

test("a claim that LOSES after an adoption removes its tree and KEEPS the branch: its commits are not deleted", () => inScratchRepository((fx) => {
  const tip = seedBranch(fx, OWN, { push: false });
  const result = claimIn(fx, { branch: OWN, records: [claimedRecord(), releasedRecord()], lose: true });
  assert.equal(result.claimed, false);
  if (result.claimed) return;
  assert.match(result.reason, /branch .* was KEPT/);
  assert.equal(existsSync(fx.tree), false, "the tree this call checked out is removed");
  assert.equal(git(fx.checkout, "rev-parse", "--verify", `refs/heads/${OWN}`).trim(), tip, "the branch and its commit survive the loss");
}));

test("an adoption that LOSES leaves the tree and stamps it back to the session it was adopted from", () => inScratchRepository((fx) => {
  git(fx.checkout, "worktree", "add", "-b", OWN, fx.tree, "origin/main");
  const stamped: string[] = [];
  const result = claimWithWorktree(ROW, SESSION, {
    branch: OWN, worktree: fx.tree, clone: fx.checkout, adopt: "worker-before", run: runWith([]), owner: () => "worker-before",
    stamp: (_tree, session) => void stamped.push(session), claim: (() => ({ claimed: false, reason: "another session took the row" })) as never,
  });
  assert.equal(result.claimed, false);
  assert.deepEqual(stamped, [SESSION, "worker-before"], "stamped to the claimant for the claim, and back when it loses");
  assert.equal(existsSync(fx.tree), true, "the tree holds somebody's work and is left");
}));

test("a branch is not adopted when the row's claim record cannot be read: an unknown owner keeps the refusal", () => inScratchRepository((fx) => {
  seedBranch(fx, OWN, { push: false });
  const run = runWith([claimedRecord()]);
  failCommentReads();
  const order: string[] = [];
  const result = claimWithWorktree(ROW, SESSION, {
    branch: OWN, worktree: fx.tree, clone: fx.checkout, run, exists: () => false, stamp: () => {}, exec: () => "",
    claim: (() => { order.push("claim"); return { claimed: true, statusMoved: true }; }) as never,
  });
  assert.equal(result.claimed, false, JSON.stringify(result));
  assert.match((result as ClaimReason).reason, /ALREADY EXISTS locally/);
  assert.equal(existsSync(fx.tree), false, "no tree is made");
  assert.deepEqual(order, [], "the claim is never asked");
}));

/** Puts a code host in place whose comment reads fail, as `gh` does in an outage. */
function failCommentReads(): void {
  const host = createFakeCodeHost();
  host.rowsWorld.failures.set("readRestComments", new Error("gh: simulated outage"));
  substituteCodeHost(host);
}
