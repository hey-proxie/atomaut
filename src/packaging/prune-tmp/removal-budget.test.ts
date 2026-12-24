// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `pruneTmp` here is handed a fake `run` and `--fixtures-only` never reads the pull request list; the one `gh`-reaching family (review leftovers) is not run, and nothing imported reaches the real `gh`
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: git -- `installTmpfiles` and `toolForm` never run `git`; the orphan check that does (`orphanOrigin`) is not imported here
/**
 * a11ign/a11ign#3849: removal is budgeted and resumable: a pause after every removal, a tree taken from its leaves over several runs, a run
 * killed mid-tree finished by the next, and the CLI's dry run and `--apply`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOST, CLI, fresh, noPause, run, procHolding, fixture, names, DOOMED_PREFIX, MAX_REMOVALS_PER_RUN, PAUSE_BETWEEN_REMOVALS_MS, doomedPaths, RemovalBudget, removeFromLeaves } from "./janitor-fixture.ts";

test("#3849: a pause follows every removal, and never fewer", () => {
  const root = fresh("pause");
  for (let i = 0; i < 5; i += 1) fixture(root, `org-retro-p${i}`, { files: 2 });
  const pauses: number[] = [];
  run(root, { pause: (ms: number) => { pauses.push(ms); } });
  const removals = 5 * 3;
  assert.equal(pauses.length, removals);
  assert.ok(pauses.every((ms) => ms === PAUSE_BETWEEN_REMOVALS_MS));
});

test("#3849: a tree larger than the budget is taken from its leaves over several runs, never in one call", () => {
  const root = fresh("large");
  const big = fixture(root, "gh-calls-big", { files: 2 * MAX_REMOVALS_PER_RUN + 40 });
  const first = run(root);
  assert.equal(first.partial.length, 1, "the budget ran out inside the tree, so it is partly removed rather than removed or failed");
  assert.equal(first.removed.length, 0);
  assert.equal(existsSync(big), false, "the tree no longer stands under its fixture name: a rename marked it");
  const doomed = doomedPaths(root);
  assert.equal(doomed.length, 1);
  assert.equal(readdirSync(doomed[0]).length, MAX_REMOVALS_PER_RUN + 40, "exactly one run's worth is gone");
  run(root);
  const third = run(root);
  assert.equal(third.removed.length, 1, "the run that finishes it reports it removed");
  assert.deepEqual(names(root), []);
});

function assertOneEntryRemoved(tree: string, before: number, step: number): number {
  assert.equal(standingEntries(tree), before - 1, `step ${step} removed exactly one entry`);
  assert.ok(existsSync(tree), "the root is the LAST thing to go");
  return standingEntries(tree);
}

function standingEntries(tree: string): number {
  return existsSync(tree) ? 1 + countEntries(tree) : 0;
}

test("#3849: removeFromLeaves takes ONE entry per call of budget 1, children before their directory", () => {
  const root = fresh("leaves");
  const tree = join(root, "tree");
  mkdirSync(join(tree, "a", "b"), { recursive: true });
  writeFileSync(join(tree, "a", "b", "leaf"), "x");
  writeFileSync(join(tree, "top"), "x");
  let before = standingEntries(tree);
  let steps = 0;
  while (!removeFromLeaves(tree, new RemovalBudget(1), noPause)) {
    steps += 1;
    before = assertOneEntryRemoved(tree, before, steps);
  }
  assert.equal(existsSync(tree), false);
  assert.equal(steps, 4, "five entries (leaf, b, a, top, root): four calls stop after one removal, the fifth removes the root and finishes");
});

function countEntries(dir: string): number {
  return readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + 1 + (e.isDirectory() ? countEntries(join(dir, e.name)) : 0), 0);
}

test("#3849: a run killed in the middle of a tree leaves a state the next run finishes", () => {
  const root = fresh("killed");
  const dir = fixture(root, "dora-resumes-k1", { hoursOld: 8, files: 50 });
  let calls = 0;
  const dies = () => { calls += 1; if (calls === 20) throw new Error("killed: the process was OOM-reaped here"); };
  const killed = run(root, { pause: dies });
  assert.equal(killed.failed.length, 1, "the run that died reports a failure, not a success");
  assert.equal(existsSync(dir), false, "the rename happened BEFORE the first removal, so the half-removed tree is under the doomed name");
  assert.equal(doomedPaths(root).length, 1);
  const next = run(root);
  assert.equal(next.removed.length, 1);
  assert.deepEqual(names(root), [], "nothing is left, though the tree's own mtime read NEW at the second run");
});

test("#3849: a doomed tree a process holds is still refused", () => {
  const root = fresh("doomedheld");
  const doomed = join(root, `${DOOMED_PREFIX}host-units-x`);
  mkdirSync(doomed);
  run(root, { procRoot: procHolding(doomed) });
  assert.ok(existsSync(doomed));
  run(root);
  assert.equal(existsSync(doomed), false, "the same tree, held by nobody, goes");
});

test("#3849: --fixtures-only walks neither the review nor the scratchpad family", () => {
  const root = fresh("only");
  const review = fixture(root, "rv-2049-leftover", { hoursOld: 99 });
  const mine = fixture(root, "host-units-only1", { hoursOld: 99 });
  const report = run(root, { families: ["fixture", "doomed"] });
  assert.ok(existsSync(review), "a review leftover is #2166's announced cycle's, not the timer's");
  assert.equal(existsSync(mine), false);
  assert.equal(report.examined, 1);
});

test("#3849: the CLI over a fixture root, dry by default and removing under --apply", () => {
  const root = fresh("cli");
  const dir = fixture(root, "watch-cli-cli1", { hoursOld: 6 });
  const env = { ...process.env, ATOMAUT_HOST: HOST };
  const listed = spawnSync(process.execPath, [CLI, `--tmp=${root}`, "--fixtures-only"], { encoding: "utf8", env });
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, /WOULD REMOVE 1 of 1/);
  assert.ok(existsSync(dir));
  const applied = spawnSync(process.execPath, [CLI, `--tmp=${root}`, "--fixtures-only", "--apply"], { encoding: "utf8", env });
  assert.equal(applied.status, 0, applied.stderr);
  assert.match(applied.stdout, /removed 1 of 1/);
  assert.equal(existsSync(dir), false);
});
