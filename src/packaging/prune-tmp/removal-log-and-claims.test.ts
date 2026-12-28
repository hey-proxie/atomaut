/**
 * The removal log and the claims that refuse a removal: a removal is logged before its delete, and a scratchpad holding a claimed row's worktree is refused whole.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { claimRefusal, recordRemoval, REMOVAL_LOG_ENV } from "../../worktree/worktree-removal.ts";
import { age, DEAD_SESSION, makeRoot, pruneTemporary, rootWithDeadScratchpad, scratchpad } from "../fixtures/prune-temporary-fixture.ts";
import type { PlantedWorktree } from "./removal-log-and-claims.types.ts";

afterEach(() => forgetActivation());

/**
 * A worktree planted inside `dir`, with the gitdir pointer and `HEAD` that `worktreeBranch` reads, and an owner file.
 * @param planted the worktree to plant
 * @param planted.dir the scratchpad it is planted in
 * @param planted.name its directory name under `scratchpad/`
 * @param planted.branch the branch its `HEAD` points at
 * @param planted.owner the text of its owner file, or `null` for none
 */
function plantWorktree({ dir, name, branch, owner }: PlantedWorktree): string {
  const tree = join(dir, "scratchpad", name);
  const gitdir = join(dir, "scratchpad", ".gitdirs", name);
  mkdirSync(tree, { recursive: true });
  mkdirSync(gitdir, { recursive: true });
  writeFileSync(join(tree, ".git"), `gitdir: ${gitdir}\n`);
  writeFileSync(join(gitdir, "HEAD"), `ref: refs/heads/${branch}\n`);
  if (owner !== null) writeFileSync(join(tree, ".a11y-owner"), `${owner}\n`);
  return tree;
}
/**
 * Installs a fake code host holding the home tracker's rows, each number mapped to its labels, all open; a row left out is one the claim read cannot find.
 * @param rows the row numbers to the labels each one carries
 */
function seededRows(rows: Record<number, string[]>): void {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = homeProjectDeclaration().tracker.find((tracker) => tracker.key === "")?.repo ?? world.repo;
  for (const [number, labels] of Object.entries(rows)) world.rows.set(Number(number), fakeRow(world, Number(number), { labels }));
  substituteCodeHost(host);
}

test("#2782 DONE-WHEN 3: a dead scratchpad HOLDING a worktree whose row is claimed is REFUSED whole; one holding an unclaimed row's is removed", () => {
  const root = makeRoot();
  const claimed = scratchpad(root, DEAD_SESSION);
  const free = scratchpad(root, "9a1f2b3c-4d5e-4f60-8a7b-0c1d2e3f4a5b");
  plantWorktree({ dir: claimed, name: "wt-2623", branch: "agent/2623-followup", owner: null });
  plantWorktree({ dir: free, name: "wt-2000", branch: "agent/done-2000", owner: "worker-2000" });
  for (const path of [claimed, free]) age(path, 100);
  seededRows({ 2623: ["in-progress", "session:worker-2623"], 2000: [] });
  const log = join(root, "removals.log");
  const report = pruneTemporary(root, { dryRun: false, procRoot: "/proc", env: {}, run: () => "[]",
    claim: (tree) => claimRefusal(tree), record: (line) => recordRemoval(line, { env: { [REMOVAL_LOG_ENV]: log } }) });
  assert.ok(existsSync(claimed), "the scratchpad holding a claimed row's worktree is still there: with a nested `.git` file its delete takes the tree with it");
  assert.ok(report.refused.some((entry) => entry.path === claimed && /row #2623, which still carries session:worker-2623/.test(entry.reason)));
  assert.equal(existsSync(free), false, "an unclaimed row's scratchpad must still be removed");
  assert.deepEqual(report.removed, [free]);
});

test("#2782 DONE-WHEN 1: a removal is logged BEFORE the delete, names the worktrees inside it and what their owner files read", () => {
  const root = makeRoot();
  const dead = scratchpad(root, DEAD_SESSION);
  const tree = plantWorktree({ dir: dead, name: "wt-2000", branch: "agent/done-2000", owner: "worker-2000" });
  age(dead, 100);
  const log = join(root, "removals.log");
  const linesAtDelete: string[] = [];
  pruneTemporary(root, { dryRun: false, procRoot: "/proc", env: {}, run: () => "[]",
    record: (line) => recordRemoval(line, { env: { [REMOVAL_LOG_ENV]: log } }),
    remove: () => { linesAtDelete.push(readFileSync(log, "utf8")); } });
  const lines = readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((entry) => entry.event), ["removing", "removed"]);
  assert.equal(lines[0].path, dead);
  assert.equal(lines[0].caller, "prune-tmp.ts");
  assert.match(lines[0].owner, new RegExp(`${tree}=worker-2000`), "the owner file is read before the tree is gone");
  assert.match(lines[0].detail, /holds worktree\(s\)/);
  assert.match(linesAtDelete[0], /"event":"removing"/, "the line was already on disk when the delete ran");
});

test("#2782: a log that cannot be written refuses the removal", () => {
  const { root, dead } = rootWithDeadScratchpad();
  const refused = pruneTemporary(root, { dryRun: false, procRoot: "/proc", env: {}, run: () => "[]",
    record: () => { throw new Error("ENOSPC"); } });
  assert.ok(existsSync(dead), "nothing was deleted");
  assert.deepEqual(refused.removed, []);
  assert.match(refused.failed[0].reason, /removal log could not be written/);
});

test("#2782: the DRY RUN lists a claimed row's scratchpad as REFUSED -- a path it calls removable is one --apply removes -- and writes no line", () => {
  const root = makeRoot();
  const claimed = scratchpad(root, DEAD_SESSION);
  plantWorktree({ dir: claimed, name: "wt-2623", branch: "agent/2623-followup", owner: null });
  age(claimed, 100);
  const lines: unknown[] = [];
  seededRows({ 2623: ["session:worker-2623"] });
  const report = pruneTemporary(root, { dryRun: true, procRoot: "/proc", env: {}, run: () => "[]",
    claim: (tree) => claimRefusal(tree), record: (line) => { lines.push(line); } });
  assert.deepEqual(report.removable, []);
  assert.ok(report.refused.some((entry) => entry.path === claimed && /session:worker-2623/.test(entry.reason)));
  assert.deepEqual(lines, [], "a listing removes nothing, so it logs no removal");
});
