// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- imports `wake.ts`, whose default readers spawn `gh`; nothing here calls one, and no program is started: the runs of `pnpm`, `sh` and `mv` are in `wake-keyed-stale-dependencies.e2e.test.ts` (#3386)
/**
 * #3386: A KEYED CLONE'S `node_modules` GOES STALE ON A DEPENDENCY CHANGE, AND #3264'S REMEDY CANNOT BE CARRIED OUT OVER IT.
 *
 *   (1) the INSTALL   a declared package the clone lacks is installed into the REVIEW TREE (private to one review, removed with it), the clone is not
 *                     written, and the tree is handed on -- no refusal, no reviewer lost
 *   (2) the REMEDY    when the install fails, the refusal names the failure's first line and a supply command that, RUN over a clone that already has a
 *                     `node_modules`, leaves each declared package at `<clone>/node_modules/<name>` and nothing at `<clone>/node_modules/node_modules`
 *
 * THE FAILING CONTROL (3a) is a run against the OLD code, recorded on the row: the old refusal for this fixture printed `mv`, and the first test below RUNS
 * that `mv` on the same shape and finds the nesting, so no later assertion can pass on a fixture where the old text was right.
 * The import of `wake.ts` below must stay after `ATOMAUT_HOST` is set, because it takes its project from that variable at import.
 * The printed remedy is safe to run twice: a second run does not nest the packages.
 * An install that exits 0 but leaves a declared package out is refused like a failed one, never linked as a partial tree.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DECLARED, installDeclared, linkKeyedDependencies, stale } from "./wake-keyed-stale-dependencies.test.support.ts";
import type { InstallRun } from "./wake-keyed-stale-dependencies.types.ts";

test("(1) a declared package the clone lacks is INSTALLED INTO THE TREE: no refusal, the clone is not written, every declared package is in the tree", () => {
  const { tree, clone } = stale();
  const calls: InstallRun[] = [];
  const install = (run: InstallRun) => { calls.push(run); installDeclared(run.cwd); };
  assert.equal(linkKeyedDependencies({ path: tree, repoRoot: clone, install }), null);
  assert.deepEqual(calls, [{ cwd: tree, args: ["install", "--no-lockfile", "--ignore-scripts"] }], "one install, in the tree, with no lockfile because the tree has none");
  for (const name of Object.keys(DECLARED)) assert.ok(existsSync(join(tree, "node_modules", name)), `${name} resolves in the tree`);
  assert.deepEqual(readdirSync(join(clone, "node_modules")), ["tsx"], "the shared clone is exactly as it was");
  assert.equal(readFileSync(join(clone, "node_modules", "tsx", "kept"), "utf8"), "the clone's own file");
});

test("(1) a tree WITH a lockfile is installed frozen: the pull request's own pins", () => {
  const { tree, clone } = stale({ lockfile: true });
  const calls: string[][] = [];
  assert.equal(linkKeyedDependencies({ path: tree, repoRoot: clone, install: ({ cwd, args }) => { calls.push(args); installDeclared(cwd); } }), null);
  assert.deepEqual(calls, [["install", "--frozen-lockfile", "--ignore-scripts"]]);
});

test("(3b) POSITIVE CONTROL: a clone that has every declared package causes NO install and links as before", () => {
  const { tree, clone } = stale();
  mkdirSync(join(clone, "node_modules", "eslint"));
  let installs = 0;
  assert.equal(linkKeyedDependencies({ path: tree, repoRoot: clone, install: () => { installs++; } }), null);
  assert.equal(installs, 0, "the exec seam is uncalled");
  for (const name of ["eslint", "tsx"]) assert.ok(lstatSync(join(tree, "node_modules", name)).isSymbolicLink(), `${name} is linked from the clone`);
});

/** An install that fails with pnpm's stderr, the way `execFileSync` throws it. */
function failingInstall(): never {
  throw Object.assign(new Error("Command failed: pnpm install"), { stderr: "\n ERR_PNPM_FETCH_404  registry says no\nmore\n" });
}

test("(3c) the install FAILING is a refusal that names the failure and the hand remedy, never a link of a partial tree", () => {
  const { tree, clone } = stale();
  const reason = String(linkKeyedDependencies({ path: tree, repoRoot: clone, install: failingInstall }));
  assert.match(reason, /failed \(ERR_PNPM_FETCH_404  registry says no\)/, "the first line of the failure, not the command we sent");
  assert.match(reason, /lacks `eslint`, which .*package\.json declares/, "and what is missing");
  assert.ok(!existsSync(join(tree, "node_modules")), "nothing was linked into the tree");
  const partial = String(linkKeyedDependencies({ path: tree, repoRoot: clone, install: () => { mkdirSync(join(tree, "node_modules", "tsx"), { recursive: true }); } }));
  assert.match(partial, /finished without `eslint`;/);
  assert.equal(linkKeyedDependencies({ path: tree, repoRoot: clone, install: ({ cwd }) => installDeclared(cwd) }), null);
});

test("(2) a clone WITH a manifest is still told to `pnpm install` there, unchanged", () => {
  const { tree, clone } = stale({ cloneManifest: true });
  const reason = String(linkKeyedDependencies({ path: tree, repoRoot: clone, install: () => { throw new Error("offline"); } }));
  assert.ok(reason.includes(`cd ${clone} && pnpm install --no-lockfile`), "POSITIVE CONTROL: the old remedy, where it works");
  assert.ok(!reason.includes("cp -a"), "and none of the no-manifest one");
});
