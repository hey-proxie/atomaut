/**
 * The primaries of the `prune-worktrees` tests in this folder, held in memory (`worktree-git-memory.ts`): their worktrees are real folders, and no program starts.
 * A test names a primary by its `root`, and `pruneWorktrees` here asks the stand-in made at that root.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { ACTIVITY_WINDOW_MS, pruneWorktrees as pruneWorktreesWithClaims } from "../../prune-worktrees/prune-worktrees-program.ts";
import { type MemoryRepository, memoryRepository } from "../../prune-worktrees/worktree-git-memory.ts";
import { stampWorktree } from "../../worktree/worktree-owner-program.ts";
import { REMOVAL_LOG_ENV } from "../../worktree/worktree-removal.ts";
import type { CommittedFile, RowRead, SeededRow, TestBody, UnknownStatusFixture, UnrefusedClaim } from "./prune-worktrees-fixture.types.ts";

process.env[REMOVAL_LOG_ENV] = join(temporaryDirectoryForFile("prune-removal-log-"), "worktree-removals");

export const NOBODY_CLAIMS = (): UnrefusedClaim => ({ refused: false });

const made = new Map<string, MemoryRepository>();

/**
 * Every removal writes a removal-log line and reads the row's claim, which a fixture must not do to the real host: a branch named like a real one would read its real row over `gh`, and removals would land in the real log. Tests about either pass their own `claim` and `record`.
 *
 * @param root the fixture repository to prune
 * @param dependencies the seams passed on, such as `now`; `claim` defaults to `NOBODY_CLAIMS`
 */
export const pruneWorktrees = (root: string, dependencies: NonNullable<Parameters<typeof pruneWorktreesWithClaims>[1]> = {}) =>
  pruneWorktreesWithClaims(root, { git: repositoryAt(root).git, claim: NOBODY_CLAIMS, ...dependencies });

/** The stand-in whose primary is at `root`. */
export function repositoryAt(root: string): MemoryRepository {
  const repository = made.get(root);
  assert.ok(repository, `no primary was made at ${root}`);
  return repository;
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
export function unknownStatusFixture(): UnknownStatusFixture {
  const repository = newRepository();
  const wt = repository.addTree("wt-unknown", { branch: "agent/unknown-status" });
  repository.forgetMain();
  return { root: repository.root, wt };
}

/** A new primary, known by its root from here on. */
export function newRepository(): MemoryRepository {
  const repository = memoryRepository();
  made.set(repository.root, repository);
  return repository;
}

/**
 * A merged clean tree, two dirty ones, a role tree and a cherry-picked one. `origin/main` is a ref the fixture controls, so "merged" is a fact it sets.
 */
export function buildFixtureRepository() {
  const repository = newRepository();
  const baseSha = repository.sha("refs/remotes/origin/main");
  const merged = repository.addTree("wt-merged-clean", { branch: "agent/merged-clean" });
  const mergedSha = committedIn(repository, merged, { file: "change.txt", content: "done\n" });
  repository.setMain(mergedSha);
  return { root: repository.root, merged, ...unmergedTrees(repository), cherryPicked: cherryPickedTree(repository), baseSha, mergedSha };
}

function unmergedTrees(repository: MemoryRepository) {
  const dirtyUncommitted = repository.addTree("wt-dirty-uncommitted", { branch: "agent/dirty-uncommitted" });
  repository.write(dirtyUncommitted, "wip.txt", "not committed\n");
  const dirtyUnmerged = repository.addTree("wt-dirty-unmerged", { branch: "agent/dirty-unmerged" });
  committedIn(repository, dirtyUnmerged, { file: "unpushed.txt", content: "real work\n" });
  return { dirtyUncommitted, dirtyUnmerged, standing: repository.addTree("wt-standing", { branch: "dispatcher/merge" }) };
}

function cherryPickedTree(repository: MemoryRepository): string {
  const cherryPicked = repository.addTree("wt-cherry-picked", { branch: "agent/cherry-picked" });
  repository.cherryPickIntoMain(committedIn(repository, cherryPicked, { file: "cherry.txt", content: "picked content\n" }));
  return cherryPicked;
}

/** Writes `file`, holding `content`, in the tree at `path` of `repository` and commits it, returning the commit. */
export function committedIn(repository: MemoryRepository, path: string, { file, content }: CommittedFile): string {
  repository.write(path, file, content);
  return repository.commit(path);
}

/** Three linked worktrees: one with a tracked edit, one of a retired session with a commit and an edit, and one with only an untracked file. */
export function buildStrandedFixture(): string {
  const repository = newRepository();
  repository.write(repository.addTree("wt-live", { branch: "agent/live" }), "app.txt", "one\nan uncommitted line\n");
  const retired = repository.addTree("wt-retired", { branch: "dispatcher/retired" });
  committedIn(repository, retired, { file: "landed.txt", content: "committed\n" });
  repository.write(retired, "app.txt", "one\nand an uncommitted one\n");
  repository.write(repository.addTree("wt-noise", { branch: "agent/noise" }), ".metadata_never_index", "");
  return repository.root;
}

export const RECORDS = ["runs/board-snapshots/a.json", "runs/board-snapshots/b.json", "runs/c.json"];

/** A primary, ONE merged and clean linked worktree, and `files` planted in its `runs/`, which git does not see. */
export function buildRecordsFixture(files: string[]) {
  const repository = newRepository();
  const worktree = repository.addTree("wt-records", { branch: "agent/records" });
  for (const file of files) plantRecord(worktree, file);
  return { root: repository.root, worktree };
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
  const repository = repositoryAt(fixture.root);
  const standing = repository.addTree("wt-standing", { detached: true });
  const standingTip = committedIn(repository, standing, { file: "policy.txt", content: "work done in a standing tree\n" });
  repository.mergeIntoMain(standingTip);
  stampWorktree(standing, "ceo");
  return { ...fixture, standing, standingTip };
}

/**
 * The `.a11y-owner` entry must stay ignored, or every stamped tree reads DIRTY and never reaches the held check. A delivered tip is a second parent of main's merge, never a point on main's own line, while the held tree reads the same zero commits ahead, so that count cannot tell them apart. An unstamped tree is left unstamped, since `worktree-owner.ts` will not invent an owner and inventing one would name whoever ran the prune. Both halves are asserted in every test that asserts either, since an emptiness assertion about the held tree is only worth reading beside a tree that is still removed.
 */
export function buildHeldFixture() {
  const repository = newRepository();
  const delivered = repository.addTree("wt-delivered", { branch: "agent/delivered-1948" });
  const tip = committedIn(repository, delivered, { file: "shipped.txt", content: "the work\n" });
  const mainTip = repository.mergeIntoMain(tip);
  assert.notEqual(tip, mainTip, "the fixture is broken if the branch fast-forwarded: a delivered tip must be a second parent");
  stampWorktree(delivered, "worker-capture");
  const held = heldTreeIn(repository);
  const unstamped = repository.addTree("wt-unstamped", { branch: "agent/unstamped-1908" });
  return { root: repository.root, delivered, held, unstamped, mainTip };
}

function heldTreeIn(repository: MemoryRepository): string {
  const held = repository.addTree("wt-held", { branch: "agent/held-1908" });
  repository.write(held, "node_modules/installed.txt", "ignored by the primary\n");
  stampWorktree(held, "worker-capture");
  return held;
}

/**
 * A worktree's own `.gitignore` is pinned at its checkout commit, so the primary's rules decide, never `--untracked-files=no`, which would hide a brand-new file nobody added: `node_modules` here is untracked by the tree's rules and ignored by the primary's. On the host the symlinks point into the primary's `node_modules`, so a recursive delete that followed one would empty it. The link target holds a file, so a delete that followed the link would show.
 */
export function buildPinnedIgnoreFixture() {
  const repository = newRepository();
  const pinned = repository.addTree("wt-pinned", { branch: "agent/pinned" });
  const genuine = repository.addTree("wt-genuine", { branch: "agent/genuine" });
  const alsoModified = repository.addTree("wt-modified", { branch: "agent/modified" });
  const linkTarget = sharedNodeModules(repository, [pinned, alsoModified]);
  repository.write(genuine, "notes.txt", "work nobody has added yet\n");
  repository.write(alsoModified, "app.txt", "edited, and tracked\n");
  return { root: repository.root, pinned, genuine, alsoModified, linkTarget };
}

function sharedNodeModules(repository: MemoryRepository, trees: string[]): string {
  const linkTarget = join(repository.root, "shared-node-modules");
  mkdirSync(join(linkTarget, "some-package"), { recursive: true });
  writeFileSync(join(linkTarget, "some-package", "index.js"), "module.exports = 1;\n");
  for (const path of trees) {
    symlinkSync(linkTarget, join(path, "node_modules"));
    repository.untracked(path, "node_modules");
  }
  return linkTarget;
}

/**
 * Installs the fake code host holding `rows`, and returns the row numbers each read was asked about, in order. A row the table does not hold is one the read cannot find, which is how a refused read looks to the caller. The code host's executor is never run, so the claim and the closed-row check are called with none.
 *
 * @param rows the rows by number, each with its state and labels
 */
export function seededRows(rows: Record<number, SeededRow>) {
  const host = createFakeCodeHost();
  seedWorld(host, rows);
  const asked: number[] = [];
  recordAskedNumbers(host, asked);
  substituteCodeHost(host);
  return { asked };
}

function seedWorld(host: ReturnType<typeof createFakeCodeHost>, rows: Record<number, SeededRow>): void {
  const world = host.rowsWorld;
  world.repo = homeProjectDeclaration().tracker.find((tracker) => tracker.key === "")?.repo ?? world.repo;
  for (const [number, { state = "OPEN", labels }] of Object.entries(rows)) world.rows.set(Number(number), fakeRow(world, Number(number), { state: state as "OPEN" | "CLOSED", labels }));
}

function recordAskedNumbers(host: ReturnType<typeof createFakeCodeHost>, asked: number[]): void {
  const operations = host.rows as unknown as Record<"rowStateAndLabelsOf" | "rowStateOf", RowRead>;
  for (const name of ["rowStateAndLabelsOf", "rowStateOf"] as const) {
    const read = operations[name];
    operations[name] = (request) => {
      asked.push(request.number);
      return read(request);
    };
  }
}

export const logLines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);

export const scratchDirectory = () => mkdtempSync(join(tmpdir(), "worktree-removal-"));

/**
 * Runs `body`, then removes every path in `paths`, even when `body` throws.
 *
 * @param paths the directories and files removed afterwards
 * @param body the test body
 */
export function withRemoved(paths: string[], body: TestBody): void {
  try {
    body();
  } finally {
    for (const path of paths) rmSync(path, { recursive: true, force: true });
  }
}
