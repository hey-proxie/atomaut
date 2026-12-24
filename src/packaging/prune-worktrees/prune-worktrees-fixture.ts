import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync, mkdtempSync, mkdirSync, writeFileSync, existsSync, realpathSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pruneWorktrees as pruneWorktreesWithClaims, ACTIVITY_WINDOW_MS } from "../../prune-worktrees.ts";
import { stampWorktree } from "../../worktree/worktree-owner.ts";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { REMOVAL_LOG_ENV } from "../../worktree/worktree-removal.ts";
import { tmpDirForFile } from "../../lib/tmp-fixture.ts";
import { copiedRepository } from "../../lib/copied-repository-fixture.ts";
import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";

process.env[REMOVAL_LOG_ENV] = join(tmpDirForFile("prune-removal-log-"), "worktree-removals");

export const NOBODY_CLAIMS: () => { refused: false } = () => ({ refused: false });

/**
 * Every removal writes a removal-log line and reads the row's claim, which a fixture must not do to the real host: a branch named like a real one would read its real row over `gh`, and removals would land in the real log. Tests about either pass their own `claim` and `record`.
 *
 * @param root the fixture repository to prune
 * @param deps the seams passed on, such as `now`; `claim` defaults to `NOBODY_CLAIMS`
 */
export const pruneWorktrees = (root: string, deps: NonNullable<Parameters<typeof pruneWorktreesWithClaims>[1]> = {}) =>
  pruneWorktreesWithClaims(root, { claim: NOBODY_CLAIMS, ...deps });

export const PRUNE_CLI = new URL("../../prune-worktrees.ts", import.meta.url).pathname;

/**
 * GIT_* is scrubbed on every spawn, including this helper: if `GIT_DIR` were set (a hook exports it), an unscrubbed call would redirect onto whatever `GIT_DIR` names instead of the fixture.
 *
 * @param cwd the directory git runs in
 * @param args the git arguments
 */
export const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: sandboxGitEnv(), encoding: "utf8" });

/**
 * Fixtures are built moments before their assertions run, so their gitdir mtimes read as now. LONG_AFTER stands in for a tree nobody has touched since it finished.
 */
export const LONG_AFTER = () => Date.now() + ACTIVITY_WINDOW_MS + 60_000;

export const headOf = (dir: string): string => git(dir, "rev-parse", "HEAD").trim();

/**
 * A primary with one commit and NO `origin/main`, and a linked worktree `wt-unknown` cut at that commit.
 * `merge-base --is-ancestor` cannot ask its question without `origin/main`, which is how a missing or renamed remote-tracking ref looks in practice, not a contrived error.
 *
 * @param prefix the prefix of the temporary directory the primary is made in
 */
export function unknownStatusFixture(prefix: string): { root: string, wt: string } {
  const root = initRepo(prefix);
  commitFile(root, { file: "base.txt", content: "base\n", message: "base" });
  const baseSha = headOf(root);
  const wt = join(root, "wt-unknown");
  git(root, "worktree", "add", "--quiet", "-b", "agent/unknown-status", wt, baseSha);
  return { root, wt };
}

/**
 * A disposable repository on `main` with a committer set. Its root is REALPATH'd: on macOS `/var` is a symlink, and `git worktree list` reports resolved paths. An unresolved root would fail every path comparison on the string, not the logic.
 *
 * @param prefix the prefix of the temporary directory's name
 */
export function initRepo(prefix: string): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  initRepoAt(root);
  return root;
}

function initRepoAt(root: string): void {
  git(root, "init", "--quiet", "-b", "main");
  git(root, "config", "user.email", "t@example.invalid");
  git(root, "config", "user.name", "Fixture");
}

/**
 * Writes `file` in `dir` with `content`, and commits it with `message`.
 *
 * @param dir the repository or worktree to commit in
 * @param spec the file to write, its content, and the commit message
 * @param spec.file the path of the file, relative to `dir`
 * @param spec.content the text written to the file
 * @param spec.message the commit message
 */
export function commitFile(dir: string, spec: { file: string, content: string, message: string }): void {
  writeFileSync(join(dir, spec.file), spec.content);
  git(dir, "add", spec.file);
  git(dir, "commit", "-q", "-m", spec.message);
}

/**
 * `refs/remotes/origin/main` is set directly, with no real remote, so "merged" is a fact this fixture controls, not something inferred from a network round-trip.
 * The checked-out `main` of the primary must advance too, or a later cherry-pick lands on the stale base and forks origin/main away from it.
 * The cherry-picked commit needs a different parent from its source commit, since cherry-picking onto the identical parent reuses the same timestamps and gives the same SHA, which is a fast-forward and not a cherry-pick.
 * Like every `build...Fixture` here, it is built once per file and each call answers a copy of its own, in a new folder.
 */
export const buildFixtureRepo = copiedRepository("a11y-prune-fixture-", fixtureRepoIn);

function fixtureRepoIn(root: string) {
  initRepoAt(root);
  commitFile(root, { file: "base.txt", content: "base\n", message: "base" });
  const baseSha = headOf(root);
  git(root, "update-ref", "refs/remotes/origin/main", baseSha);
  const { merged, mergedSha } = mergedTree(root, baseSha);
  const { dirtyUncommitted, dirtyUnmerged, standing } = unmergedTrees(root, mergedSha);
  const { cherryPicked, cherrySourceSha } = cherryPickedTree(root, mergedSha);
  landCherryPick(root, cherrySourceSha);
  return { root, merged, dirtyUncommitted, dirtyUnmerged, standing, cherryPicked, baseSha, mergedSha };
}

function mergedTree(root: string, baseSha: string): { merged: string, mergedSha: string } {
  const merged = join(root, "wt-merged-clean");
  const mergedSha = committedWorktree(root, { dir: merged, branch: "agent/merged-clean", base: baseSha, file: "change.txt", content: "done\n", message: "finished work" });
  git(root, "update-ref", "refs/remotes/origin/main", mergedSha);
  git(root, "reset", "--hard", "--quiet", mergedSha);
  return { merged, mergedSha };
}

function unmergedTrees(root: string, mergedSha: string): { dirtyUncommitted: string, dirtyUnmerged: string, standing: string } {
  const dirtyUncommitted = join(root, "wt-dirty-uncommitted");
  git(root, "worktree", "add", "--quiet", "-b", "agent/dirty-uncommitted", dirtyUncommitted, mergedSha);
  writeFileSync(join(dirtyUncommitted, "wip.txt"), "not committed\n");
  const dirtyUnmerged = join(root, "wt-dirty-unmerged");
  committedWorktree(root, { dir: dirtyUnmerged, branch: "agent/dirty-unmerged", base: mergedSha, file: "unpushed.txt", content: "real work\n", message: "not yet merged" });
  const standing = join(root, "wt-standing");
  git(root, "worktree", "add", "--quiet", "-b", "dispatcher/merge", standing, mergedSha);
  return { dirtyUncommitted, dirtyUnmerged, standing };
}

function cherryPickedTree(root: string, mergedSha: string): { cherryPicked: string, cherrySourceSha: string } {
  const cherryPicked = join(root, "wt-cherry-picked");
  const cherrySourceSha = committedWorktree(root, { dir: cherryPicked, branch: "agent/cherry-picked", base: mergedSha, file: "cherry.txt", content: "picked content\n", message: "the change that gets cherry-picked" });
  return { cherryPicked, cherrySourceSha };
}

function landCherryPick(root: string, cherrySourceSha: string): void {
  commitFile(root, { file: "unrelated.txt", content: "unrelated upstream work\n", message: "unrelated upstream commit, so the cherry-pick below has a different parent" });
  git(root, "cherry-pick", "--quiet", cherrySourceSha);
  const cherryLandedSha = headOf(root);
  assert.notEqual(cherryLandedSha, cherrySourceSha,
    "the fixture itself is broken if the cherry-pick reused the source SHA -- it must be a real, "
    + "different commit with equivalent content, or this fixture proves nothing");
  git(root, "update-ref", "refs/remotes/origin/main", cherryLandedSha);
}

/**
 * Adds a linked worktree of `root` at `spec.dir` on a new `spec.branch` from `spec.base`, commits one file in it, and returns that commit's SHA.
 *
 * @param root the primary the worktree is added to
 * @param spec the worktree's directory, branch, base commit, and the one file committed in it
 * @param spec.dir the directory the worktree is added at
 * @param spec.branch the new branch checked out in it
 * @param spec.base the commit the branch is cut from
 * @param spec.file the path of the file committed in it
 * @param spec.content the text written to that file
 * @param spec.message the commit message
 */
export function committedWorktree(root: string, spec: { dir: string, branch: string, base: string, file: string, content: string, message: string }): string {
  git(root, "worktree", "add", "--quiet", "-b", spec.branch, spec.dir, spec.base);
  commitFile(spec.dir, spec);
  return headOf(spec.dir);
}

export const REMOVABLE_TREE = {
  merge: "merged" as const, workingTreeClean: true, contentMerged: false,
  recentlyActive: false as boolean | "unknown",
};

/**
 * `dryRun` is computed in `main()` from `process.argv`, so a mutation there passes every test that calls the export and removes worktrees on an unattended run. A refused flag is therefore run through the CLI, since an acceptance command's verdict is its exit code and a nonzero correct answer cannot be one. The CLI takes no `now` and rewrites the index itself, so a fixture built moments ago reads ACTIVE through it.
 *
 * @param repoRoot the repository the CLI is pointed at
 * @param args the command-line flags, such as `--apply`
 */
export const runCli = (repoRoot: string, ...args: string[]) => {
  try {
    const stdout = execFileSync(process.execPath, [PRUNE_CLI, repoRoot, ...args],
      { env: sandboxGitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    const failure = err as { status?: number; stdout?: string; stderr?: string };
    return { status: failure.status ?? -1, stdout: failure.stdout ?? "", stderr: failure.stderr ?? "" };
  }
};

export const buildStrandedFixture = copiedRepository("a11y-stranded-", strandedRepoIn);

function strandedRepoIn(root: string): string {
  primaryAtOrigin(root, { file: "base.txt", content: "base\n", message: "base" });
  addLiveTree(root);
  addRetiredTree(root);
  addNoiseTree(root);
  return root;
}

function addLiveTree(root: string): void {
  const live = join(root, "wt-live");
  git(root, "worktree", "add", "--quiet", "-b", "agent/live", live, "main");
  writeFileSync(join(live, "base.txt"), "base\nan uncommitted line\n");
}

function addRetiredTree(root: string): void {
  const retired = join(root, "wt-retired");
  git(root, "worktree", "add", "--quiet", "-b", "dispatcher/retired", retired, "main");
  commitFile(retired, { file: "landed.txt", content: "committed\n", message: "a commit origin/main does not have" });
  writeFileSync(join(retired, "base.txt"), "base\nand an uncommitted one\n");
}

function addNoiseTree(root: string): void {
  const noise = join(root, "wt-noise");
  git(root, "worktree", "add", "--quiet", "-b", "agent/noise", noise, "main");
  writeFileSync(join(noise, ".metadata_never_index"), "");
}

/**
 * Makes `root` a primary whose one commit, `file` with `content`, is `origin/main`.
 *
 * @param root the existing directory the primary is made in
 * @param spec the file and content of the one commit, and its message
 * @param spec.file the path of the file committed
 * @param spec.content the text written to that file
 * @param spec.message the commit message
 */
export function primaryAtOrigin(root: string, spec: { file: string, content: string, message: string }): void {
  initRepoAt(root);
  commitFile(root, spec);
  git(root, "update-ref", "refs/remotes/origin/main", headOf(root));
}

export const RECORDS = ["runs/board-snapshots/a.json", "runs/board-snapshots/b.json", "runs/c.json"];

/** A primary that ignores `/runs`, ONE merged and clean linked worktree, and `files` planted in its `runs/`. */
export function buildRecordsFixture(files: string[]) {
  const { root, worktree } = recordsRepo();
  for (const file of files) plantRecord(worktree, file);
  return { root, worktree };
}

const recordsRepo = copiedRepository("a11y-prune-records-", (root) => {
  primaryAtOrigin(root, { file: ".gitignore", content: "/runs\n", message: "base" });
  const worktree = join(root, "wt-records");
  git(root, "worktree", "add", "--quiet", "-b", "agent/records", worktree);
  return { root, worktree };
});

export function plantRecord(checkout: string, file: string) {
  mkdirSync(dirname(join(checkout, file)), { recursive: true });
  writeFileSync(join(checkout, file), `{"record":"${file}"}\n`);
}

/**
 * `buildHeldFixture`, plus a stamped detached tree whose own commit has merged. Standing trees are detached and reused across rows, so one is held on what it is, not on where its HEAD sits.
 */
export const buildStandingFixture = copiedRepository("a11y-prune-standing-", standingRepoIn);

function standingRepoIn(root: string) {
  const fixture = heldRepoIn(root);
  const { standing, tip } = commitStandingWork(root, fixture.mainTip);
  git(root, "merge", "--no-ff", "--quiet", "-m", "Merge pull request #2149", tip);
  git(root, "update-ref", "refs/remotes/origin/main", git(root, "rev-parse", "HEAD").trim());
  stampWorktree(standing, "ceo");
  return { ...fixture, standing, standingTip: tip };
}

function commitStandingWork(root: string, mainTip: string): { standing: string, tip: string } {
  const standing = join(root, "wt-standing");
  git(root, "worktree", "add", "--quiet", "--detach", standing, mainTip);
  writeFileSync(join(standing, "policy.txt"), "work done in a standing tree\n");
  git(standing, "add", "policy.txt");
  git(standing, "commit", "-q", "-m", "work that lands from a detached tree");
  const tip = git(standing, "rev-parse", "HEAD").trim();
  return { standing, tip };
}

/**
 * The `.a11y-owner` entry must stay ignored, or every stamped tree reads DIRTY and never reaches the held check. A delivered tip is a second parent of main's merge, never a point on main's own line, while the held tree reads the same zero commits ahead, so that count cannot tell them apart. An unstamped tree is left unstamped, since `worktree-owner.ts` will not invent an owner and inventing one would name whoever ran the prune. Both halves are asserted in every test that asserts either, since an emptiness assertion about the held tree is only worth reading beside a tree that is still removed.
 */
export const buildHeldFixture = copiedRepository("a11y-prune-held-", heldRepoIn);

function heldRepoIn(root: string) {
  primaryAtOrigin(root, { file: ".gitignore", content: "node_modules\n.a11y-owner\n", message: "base" });
  const delivered = addDeliveredWork(root);
  const mainTip = mergeDelivered(root, delivered);
  const held = addHeldTree(root, mainTip);
  const unstamped = join(root, "wt-unstamped");
  git(root, "worktree", "add", "--quiet", "-b", "agent/unstamped-1908", unstamped, mainTip);
  return { root, delivered, held, unstamped, mainTip };
}

function addDeliveredWork(root: string): string {
  const delivered = join(root, "wt-delivered");
  git(root, "worktree", "add", "--quiet", "-b", "agent/delivered-1948", delivered);
  writeFileSync(join(delivered, "shipped.txt"), "the work\n");
  git(delivered, "add", "shipped.txt");
  git(delivered, "commit", "-q", "-m", "work that lands");
  return delivered;
}

function mergeDelivered(root: string, delivered: string): string {
  git(root, "merge", "--no-ff", "--quiet", "-m", "Merge pull request #1948", "agent/delivered-1948");
  const mainTip = git(root, "rev-parse", "HEAD").trim();
  git(root, "update-ref", "refs/remotes/origin/main", mainTip);
  assert.notEqual(git(delivered, "rev-parse", "HEAD").trim(), mainTip,
    "the fixture is broken if the branch fast-forwarded: a delivered tip must be a second parent, or this "
    + "fixture proves nothing about the line it is meant to be off");
  stampWorktree(delivered, "worker-capture");
  return mainTip;
}

function addHeldTree(root: string, mainTip: string): string {
  const held = join(root, "wt-held");
  git(root, "worktree", "add", "--quiet", "-b", "agent/held-1908", held, mainTip);
  mkdirSync(join(held, "node_modules"), { recursive: true });
  writeFileSync(join(held, "node_modules", "installed.txt"), "ignored by the primary\n");
  stampWorktree(held, "worker-capture");
  return held;
}

/**
 * A worktree's own `.gitignore` is pinned at its checkout commit, so the primary's rules decide, never `--untracked-files=no`, which would hide a brand-new file nobody added. On the host the symlinks point into the primary's `node_modules`, so a recursive delete that followed one would empty it. The link target holds a file, so a delete that followed the link would show.
 */
export const buildPinnedIgnoreFixture = copiedRepository("a11y-prune-pinned-ignore-", pinnedIgnoreRepoIn);

function pinnedIgnoreRepoIn(root: string) {
  const baseSha = pinnedPrimary(root);
  const { pinned, genuine, alsoModified } = pinnedWorktrees(root, baseSha);
  const linkTarget = sharedNodeModules(root, [pinned, alsoModified]);
  writeFileSync(join(genuine, "notes.txt"), "work nobody has added yet\n");
  writeFileSync(join(alsoModified, "base.txt"), "edited, and tracked\n");
  unanchorRule(root);
  return { root, pinned, genuine, alsoModified, linkTarget };
}

function pinnedPrimary(root: string): string {
  initRepoAt(root);
  writeFileSync(join(root, "base.txt"), "base\n");
  writeFileSync(join(root, ".gitignore"), "node_modules/\n");
  git(root, "add", "base.txt", ".gitignore");
  git(root, "commit", "-q", "-m", "base, with the anchored ignore rule");
  const baseSha = git(root, "rev-parse", "HEAD").trim();
  git(root, "update-ref", "refs/remotes/origin/main", baseSha);
  return baseSha;
}

function pinnedWorktrees(root: string, baseSha: string): { pinned: string, genuine: string, alsoModified: string } {
  const pinned = join(root, "wt-pinned");
  const genuine = join(root, "wt-genuine");
  const alsoModified = join(root, "wt-modified");
  for (const [path, branch] of [[pinned, "agent/pinned"], [genuine, "agent/genuine"],
    [alsoModified, "agent/modified"]] as const) {
    git(root, "worktree", "add", "--quiet", "-b", branch, path, baseSha);
  }
  return { pinned, genuine, alsoModified };
}

function sharedNodeModules(root: string, trees: string[]): string {
  const linkTarget = join(root, "shared-node-modules");
  mkdirSync(join(linkTarget, "some-package"), { recursive: true });
  writeFileSync(join(linkTarget, "some-package", "index.js"), "module.exports = 1;\n");
  for (const path of trees) {
    execFileSync("ln", ["-s", linkTarget, join(path, "node_modules")], { encoding: "utf8" });
  }
  return linkTarget;
}

function unanchorRule(root: string): void {
  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  git(root, "commit", "-q", "-am", "#1983/#1994: unanchored, so a symlink matches too");
  git(root, "update-ref", "refs/remotes/origin/main", git(root, "rev-parse", "HEAD").trim());
}

/**
 * Installs the fake code host holding `rows`, and returns the row numbers each read was asked about, in order. A row the table does not hold is one the read cannot find, which is how a refused read looks to the caller. The code host's executor is never run, so the claim and the closed-row check are called with none.
 *
 * @param rows the rows by number, each with its state and labels
 */
export function seededRows(rows: Record<number, { state?: string; labels: string[] }>) {
  const host = createFakeCodeHost();
  seedWorld(host, rows);
  const asked: number[] = [];
  recordAskedNumbers(host, asked);
  substituteCodeHost(host);
  return { asked };
}

function seedWorld(host: ReturnType<typeof createFakeCodeHost>, rows: Record<number, { state?: string; labels: string[] }>): void {
  const world = host.rowsWorld;
  world.repo = homeProjectDeclaration().tracker.find((tracker) => tracker.key === "")?.repo ?? world.repo;
  for (const [number, { state = "OPEN", labels }] of Object.entries(rows)) world.rows.set(Number(number), fakeRow(world, Number(number), { state: state as "OPEN" | "CLOSED", labels }));
}

function recordAskedNumbers(host: ReturnType<typeof createFakeCodeHost>, asked: number[]): void {
  const operations = host.rows as unknown as Record<"rowStateAndLabelsOf" | "rowStateOf", (request: { number: number }) => unknown>;
  for (const name of ["rowStateAndLabelsOf", "rowStateOf"] as const) {
    const read = operations[name];
    operations[name] = (request) => {
      asked.push(request.number);
      return read(request);
    };
  }
}

export const logLines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);

export const scratchDir = () => mkdtempSync(join(tmpdir(), "worktree-removal-"));

/**
 * A git failure with exit status 128, the status a refused or unreadable git call returns.
 *
 * @param message the error text
 */
export function statusError(message: string): Error {
  return Object.assign(new Error(message), { status: 128 });
}

/**
 * Runs `body`, then removes every path in `paths`, even when `body` throws.
 *
 * @param paths the directories and files removed afterwards
 * @param body the test body
 */
export function withRemoved(paths: string[], body: () => void): void {
  try {
    body();
  } finally {
    for (const path of paths) rmSync(path, { recursive: true, force: true });
  }
}
