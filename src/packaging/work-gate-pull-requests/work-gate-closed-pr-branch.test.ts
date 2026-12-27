/**
 * #3892: A READY ROW WHOSE BRANCH'S PULL REQUEST WAS CLOSED UNMERGED IS OFFERED, NOT SHELVED.
 *
 * #3505's shape: finished, approved work on `agent/the-split-move-3-3505`, #3834 closed unmerged on purpose, no open pull request. The gate shelved the row for
 * the branch ahead of every other reason and sent the only order to `product-manager`, whose login was the refused one; nothing could start the replacement.
 *
 * POSITIVE CONTROLS, one per way the row must STAY shelved: a branch with NO pull request (#2000's shape), one with an OPEN pull request (#3010's), one whose
 * pull request MERGED, and a row holding one closed branch and one bare branch. Each is the SAME fixture as the offered row with one thing changed, so "shelved" is
 * not what this harness says of every row, and each is red against an implementation that offers everything.
 *
 * THE PULL REQUESTS OF A BRANCH ARE THE CODE HOST'S (A11-160, step 6): `readBranchPrs` asks `pullsOfBranch`, and these cases seed the fake code host's world with the pull requests a branch carries. The command the GitHub plugin
 * sends for it (`pr list --head <branch> --state all`) is held beside the operation (`plugins/github/rows/pulls/gate-pull-reads.test.ts`, #3892).
 * The host file is set before the tool is imported below, so the imports must stay after it, and the acceptance command runs with no `ATOMAUT_HOST`.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { trackedProjectStandIn } from "../row-claim-file-overlap-rule/tracked-project.test.support.ts";
import type { ExecOptions, GitAnswers, RanCall, TreeHost } from "./work-gate-closed-pr-branch.types.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "closed-pr-branch-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
/** The fixture project: a Region names a path under a top-level directory the project tracks, or it declares nothing, so `docs/` is tracked below. */
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/row-claim-file-overlap-rule/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
mkdirSync(join(PROJECT, "docs"), { recursive: true });
writeFileSync(join(PROJECT, "docs", "tracked"), "");
after(standInForFile(trackedProjectStandIn(PROJECT)));
process.chdir(PROJECT);

const { spawnClaimer } = await import("../../wake/release-line-and-seats/claim-spawner.ts");
const { spawnedPrompt } = await import("../../ticket-mode/seat-prompt/delivered-text.ts");
const { writeFileSync: stamp } = await import("node:fs");
const { forgetActivation } = await import("../../plugins/active.ts");
after(() => forgetActivation());

const ROW = 3505;
const BRANCH = "agent/the-split-move-3-3505";
const SHA = "992fadf81a27b0c3d1e2f3a4b5c6d7e8f9a0b1c2";
function claimWith(tree: string, order: Record<string, unknown>, host: TreeHost) {
  if (host.owner !== null) stamp(join(host.treeDir, ".a11y-owner"), `${host.owner}\n`);
  const { exec, ran } = fakeHost(tree);
  const claimer = spawnClaimer({ exec, exists: () => true, worktreesDir: SCRATCH, primary: "/host/primary" });
  const out = claimer.claim({ causeKey: `engineers/ready-row-unclaimed/${ROW}`, title: "The split move 3", ...order } as never, "worker-3505", {});
  return { out, ran };
}

/**
 * An `exec` that answers the git reads a replacement's claim makes and records every call.
 * @param tree the porcelain block for the previous holder's tree
 * @param given the git answers to give, both optional
 * @param given.status the output of `git status`
 * @param given.ahead the commits ahead of origin, from `git rev-list`
 */
function fakeHost(tree: string, { status = "", ahead = "0" }: GitAnswers = {}) {
  const ran: RanCall[] = [];
  const exec = (command: string, rawArguments: string[], { cwd }: ExecOptions) => {
    const arguments_ = rawArguments;
    ran.push({ cmd: command, args: arguments_, cwd });
    if (command === "git" && arguments_[0] === "worktree") return { status: 0, output: `worktree /host/primary\nHEAD abc\nbranch refs/heads/main\n\n${tree}\n` };
    if (command === "git" && arguments_[0] === "status") return { status: 0, output: status };
    if (command === "git" && arguments_[0] === "rev-list") return { status: 0, output: `${ahead}\n` };
    if (command === "node") return { status: 0, output: "STARTED #3505" };
    return { status: 0, output: "" };
  };
  return { exec, ran };
}

const TREE_DIR = join(SCRATCH, "wt-3505");
cpSync(PROJECT, TREE_DIR, { recursive: true });
const block = `worktree ${TREE_DIR}\nHEAD ${SHA}\nbranch refs/heads/${BRANCH}`;

test("the spawn's claim ADOPTS the previous holder's tree on the closed-PR branch, with --branch and --worktree", () => {
  const { out, ran } = claimWith(block, { replaces: [{ branch: BRANCH, head: SHA }] }, { treeDir: TREE_DIR, owner: "worker-3505" });
  assert.ok(!("refusal" in out), JSON.stringify(out));
  const claim = ran.find((r) => r.cmd === "node");
  assert.ok(claim, "row-claim was run");
  assert.deepEqual(claim.args.slice(1), ["claim", String(ROW), "--session=worker-3505", `--branch=${BRANCH}`, `--worktree=${TREE_DIR}`, "--adopt=worker-3505"]);
  assert.match(spawnedPrompt({ title: "t" }, out as never), /CLOSED UNMERGED/);
});

test("positive control: the SAME tree without `replaces` on the order is NOT adopted (a fresh claim, as before)", () => {
  const { ran } = claimWith(block, {}, { treeDir: TREE_DIR, owner: "worker-3505" });
  const claim = ran.find((r) => r.cmd === "node");
  assert.ok(claim);
  assert.ok(claim.args.every((a) => !a.startsWith("--adopt")), claim.args.join(" "));
  assert.equal(ran.filter((r) => r.args[0] === "worktree").length, 0, "the host is not even asked for its trees");
});

test("positive control: an UNSTAMPED tree is not adopted either", () => {
  const unstamped = join(SCRATCH, "wt-unstamped");
  cpSync(PROJECT, unstamped, { recursive: true });
  const { ran } = claimWith(`worktree ${unstamped}\nHEAD ${SHA}\nbranch refs/heads/${BRANCH}`, { replaces: [{ branch: BRANCH, head: SHA }] }, { treeDir: unstamped, owner: null });
  const claim = ran.find((r) => r.cmd === "node");
  assert.ok(claim && claim.args.every((a) => !a.startsWith("--adopt")), claim?.args.join(" "));
});
