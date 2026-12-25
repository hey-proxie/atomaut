/**
 * The primaries of the `prune-worktrees` tests in this folder, held in memory (`worktree-git-memory.ts`): their worktrees are real folders, and no program starts.
 * A test names a primary by its `root`, and `pruneWorktrees` here asks the stand-in made at that root.
 */
import assert from "node:assert/strict";
import { rmSync, mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pruneWorktrees as pruneWorktreesWithClaims, ACTIVITY_WINDOW_MS } from "../../prune-worktrees.ts";
import { memoryRepository, type MemoryRepository } from "../../prune-worktrees/worktree-git-memory.ts";
import { stampWorktree } from "../../worktree/worktree-owner.ts";
import { REMOVAL_LOG_ENV } from "../../worktree/worktree-removal.ts";
import { temporaryDirectoryForFile } from "../../lib/tmp-fixture.ts";
import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";

process.env[REMOVAL_LOG_ENV] = join(temporaryDirectoryForFile("prune-removal-log-"), "worktree-removals");

export const NOBODY_CLAIMS: () => { refused: false } = () => ({ refused: false });

const made = new Map<string, MemoryRepository>();

/**
 * Every removal writes a removal-log line and reads the row's claim, which a fixture must not do to the real host: a branch named like a real one would read its real row over `gh`, and removals would land in the real log. Tests about either pass their own `claim` and `record`.
 *
 * @param root the fixture repository to prune
 * @param deps the seams passed on, such as `now`; `claim` defaults to `NOBODY_CLAIMS`
 */
export const pruneWorktrees = (root: string, deps: NonNullable<Parameters<typeof pruneWorktreesWithClaims>[1]> = {}) =>
  pruneWorktreesWithClaims(root, { git: repositoryAt(root).git, claim: NOBODY_CLAIMS, ...deps });

/** The stand-in whose primary is at `root`. */
export function repositoryAt(root: string): MemoryRepository {
  const repo = made.get(root);
  assert.ok(repo, `no primary was made at ${root}`);
  return repo;
}

/**
 * Fixtures are built moments before their assertions run, so their gitdir mtimes read as now. LONG_AFTER stands in for a tree nobody has touched since it finished.
 */
export const REMOVABLE_TREE = {
  merge: "merged" as const, workingTreeClean: true, contentMerged: false,
  recentlyActive: false as boolean | "unknown",
};

export const LONG_AFTER = () => Date.now() + ACTIVITY_WINDOW_MS + 60_000;

/**
 * A primary with NO `origin/main`, and a linked worktree `wt-unknown`: the merge question cannot be asked without it, which is how a missing or renamed remote-tracking ref looks in practice.
 */
export function unknownStatusFixture(): { root: string, wt: string } {
  const repo = newRepository();
  const wt = repo.addTree("wt-unknown", { branch: "agent/unknown-status" });
  repo.forgetMain();
  return { root: repo.root, wt };
}

/** A new primary, known by its root from here on. */
export function newRepository(): MemoryRepository {
  const repo = memoryRepository();
  made.set(repo.root, repo);
  return repo;
}

/**
 * A merged clean tree, two dirty ones, a role tree and a cherry-picked one. `origin/main` is a ref the fixture controls, so "merged" is a fact it sets.
 */
export function buildFixtureRepository() {
  const repo = newRepository();
  const baseSha = repo.sha("refs/remotes/origin/main");
  const merged = repo.addTree("wt-merged-clean", { branch: "agent/merged-clean" });
  const mergedSha = committedIn(repo, merged, { file: "change.txt", content: "done\n" });
  repo.setMain(mergedSha);
  return { root: repo.root, merged, ...unmergedTrees(repo), cherryPicked: cherryPickedTree(repo), baseSha, mergedSha };
}

function unmergedTrees(repo: MemoryRepository) {
  const dirtyUncommitted = repo.addTree("wt-dirty-uncommitted", { branch: "agent/dirty-uncommitted" });
  repo.write(dirtyUncommitted, "wip.txt", "not committed\n");
  const dirtyUnmerged = repo.addTree("wt-dirty-unmerged", { branch: "agent/dirty-unmerged" });
  committedIn(repo, dirtyUnmerged, { file: "unpushed.txt", content: "real work\n" });
  return { dirtyUncommitted, dirtyUnmerged, standing: repo.addTree("wt-standing", { branch: "dispatcher/merge" }) };
}

function cherryPickedTree(repo: MemoryRepository): string {
  const cherryPicked = repo.addTree("wt-cherry-picked", { branch: "agent/cherry-picked" });
  repo.cherryPickIntoMain(committedIn(repo, cherryPicked, { file: "cherry.txt", content: "picked content\n" }));
  return cherryPicked;
}

/** Writes `file`, holding `content`, in the tree at `path` of `repo` and commits it, returning the commit. */
export function committedIn(repo: MemoryRepository, path: string, { file, content }: { file: string; content: string; }): string {
  repo.write(path, file, content);
  return repo.commit(path);
}

/** Three linked worktrees: one with a tracked edit, one of a retired session with a commit and an edit, and one with only an untracked file. */
export function buildStrandedFixture(): string {
  const repo = newRepository();
  repo.write(repo.addTree("wt-live", { branch: "agent/live" }), "app.txt", "one\nan uncommitted line\n");
  const retired = repo.addTree("wt-retired", { branch: "dispatcher/retired" });
  committedIn(repo, retired, { file: "landed.txt", content: "committed\n" });
  repo.write(retired, "app.txt", "one\nand an uncommitted one\n");
  repo.write(repo.addTree("wt-noise", { branch: "agent/noise" }), ".metadata_never_index", "");
  return repo.root;
}

export const RECORDS = ["runs/board-snapshots/a.json", "runs/board-snapshots/b.json", "runs/c.json"];

/** A primary, ONE merged and clean linked worktree, and `files` planted in its `runs/`, which git does not see. */
export function buildRecordsFixture(files: string[]) {
  const repo = newRepository();
  const worktree = repo.addTree("wt-records", { branch: "agent/records" });
  for (const file of files) plantRecord(worktree, file);
  return { root: repo.root, worktree };
}

export function plantRecord(checkout: string, file: string) {
  mkdirSync(dirname(join(checkout, file)), { recursive: true });
  writeFileSync(join(checkout, file), `{"record":"${file}"}\n`);
}

/**
 * `buildHeldFixture`, plus a stamped detached tree whose own commit has merged. Standing trees are detached and reused across rows, so one is held on what it is, not on where its HEAD sits.
 */
export function buildStandingFixture() {
  const fixture = buildHeldFixture();
  const repo = repositoryAt(fixture.root);
  const standing = repo.addTree("wt-standing", { branch: null });
  const standingTip = committedIn(repo, standing, { file: "policy.txt", content: "work done in a standing tree\n" });
  repo.mergeIntoMain(standingTip);
  stampWorktree(standing, "ceo");
  return { ...fixture, standing, standingTip };
}

/**
 * The `.a11y-owner` entry must stay ignored, or every stamped tree reads DIRTY and never reaches the held check. A delivered tip is a second parent of main's merge, never a point on main's own line, while the held tree reads the same zero commits ahead, so that count cannot tell them apart. An unstamped tree is left unstamped, since `worktree-owner.ts` will not invent an owner and inventing one would name whoever ran the prune. Both halves are asserted in every test that asserts either, since an emptiness assertion about the held tree is only worth reading beside a tree that is still removed.
 */
export function buildHeldFixture() {
  const repo = newRepository();
  const delivered = repo.addTree("wt-delivered", { branch: "agent/delivered-1948" });
  const tip = committedIn(repo, delivered, { file: "shipped.txt", content: "the work\n" });
  const mainTip = repo.mergeIntoMain(tip);
  assert.notEqual(tip, mainTip, "the fixture is broken if the branch fast-forwarded: a delivered tip must be a second parent");
  stampWorktree(delivered, "worker-capture");
  const held = heldTreeIn(repo);
  const unstamped = repo.addTree("wt-unstamped", { branch: "agent/unstamped-1908" });
  return { root: repo.root, delivered, held, unstamped, mainTip };
}

function heldTreeIn(repo: MemoryRepository): string {
  const held = repo.addTree("wt-held", { branch: "agent/held-1908" });
  repo.write(held, "node_modules/installed.txt", "ignored by the primary\n");
  stampWorktree(held, "worker-capture");
  return held;
}

/**
 * A worktree's own `.gitignore` is pinned at its checkout commit, so the primary's rules decide, never `--untracked-files=no`, which would hide a brand-new file nobody added: `node_modules` here is untracked by the tree's rules and ignored by the primary's. On the host the symlinks point into the primary's `node_modules`, so a recursive delete that followed one would empty it. The link target holds a file, so a delete that followed the link would show.
 */
export function buildPinnedIgnoreFixture() {
  const repo = newRepository();
  const pinned = repo.addTree("wt-pinned", { branch: "agent/pinned" });
  const genuine = repo.addTree("wt-genuine", { branch: "agent/genuine" });
  const alsoModified = repo.addTree("wt-modified", { branch: "agent/modified" });
  const linkTarget = sharedNodeModules(repo, [pinned, alsoModified]);
  repo.write(genuine, "notes.txt", "work nobody has added yet\n");
  repo.write(alsoModified, "app.txt", "edited, and tracked\n");
  return { root: repo.root, pinned, genuine, alsoModified, linkTarget };
}

function sharedNodeModules(repo: MemoryRepository, trees: string[]): string {
  const linkTarget = join(repo.root, "shared-node-modules");
  mkdirSync(join(linkTarget, "some-package"), { recursive: true });
  writeFileSync(join(linkTarget, "some-package", "index.js"), "module.exports = 1;\n");
  for (const path of trees) {
    symlinkSync(linkTarget, join(path, "node_modules"));
    repo.untracked(path, "node_modules");
  }
  return linkTarget;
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
