/**
 * HEY-247: the board runs a project's declared `beforeTick` itself when its checkout has been behind for 10 minutes, and records what came of it.
 * Over the in-memory git (`claim-git-history.e2e.test.ts` holds it to real git); `mover.e2e.test.ts` moves a real checkout.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import type { Git } from "../worktree-ready/worktree.ts";
import { argvOf, projectCheckoutPass, type MoverDeps } from "./mover.ts";
import { readRecord } from "./record.ts";

const memory = memoryClaimGit();
const git: Git = async (cwd, args) => memory.git(cwd, ...args);
const ask = (cwd: string, ...args: string[]) => memory.git(cwd, ...args).trim();
const headOf = (checkout: string) => ask(checkout, "rev-parse", "HEAD");
const refOf = (checkout: string, ref: string) => ask(checkout, "rev-parse", ref);

/** A project's `checkout`, detached at origin's `main`, and a function that pushes a file to that `main` and answers its commit's time in ms. */
function checkoutFixture() {
  const checkout = join(tmpDir("project-checkout-clone-"), "project");
  memory.clone(checkout, { first: "first" });
  ask(checkout, "checkout", "--quiet", "--detach", "origin/main");
  const remote = memory.remote(checkout);
  const pushCommit = (name: string) => Number(ask(checkout, "log", "-1", "--format=%ct", remote.commit("main", { [name]: name }, { message: name }))) * 1000;
  return { checkout, pushCommit };
}

const COMMAND = "agent-org primary:update";
const TEN_MINUTES = 600_000;

/**
 * Deps over `checkout`, whose project declares `beforeTick`; the stand-in command records each call and, when its result is ok, detaches the checkout at origin's `main` as `primary:update` does.
 * @param checkout the project's checkout
 * @param over the declared command (`beforeTick`), the clock (`now`), and the `results` the stand-in answers in turn
 */
function depsFor(checkout: string, over: Readonly<{ beforeTick?: string | null; now?: number; results?: { status: number; output: string }[] }> = {}): { deps: MoverDeps; runs: string[]; said: string[] } {
  const runs: string[] = [];
  const said: string[] = [];
  const results = over.results ?? [];
  const deps: MoverDeps = {
    git, say: (line) => said.push(line), toolRoot: "/tool", nodePath: "/node", now: () => over.now ?? Date.now(),
    projects: () => [{ id: "a11ign", checkout, beforeTick: over.beforeTick === undefined ? COMMAND : over.beforeTick }],
    run: async (cwd, argv) => {
      runs.push(`${cwd} :: ${argv.join(" ")}`);
      const result = results.shift() ?? { status: 0, output: "" };
      if (result.status === 0) ask(cwd, "checkout", "--quiet", "--detach", "origin/main");
      return result;
    },
  };
  return { deps, runs, said };
}

test("a checkout behind for 10 minutes has its declared command run in it, and ends at origin's main", async () => {
  const { checkout, pushCommit } = checkoutFixture();
  const at = pushCommit("second");
  const { deps, runs } = depsFor(checkout, { now: at + TEN_MINUTES });
  await projectCheckoutPass(deps)();
  assert.deepEqual(runs, [`${checkout} :: /node /tool/src/bin.ts primary:update`]);
  assert.equal(headOf(checkout), refOf(checkout, "origin/main"));
  const record = await readRecord(checkout);
  assert.equal(record.ref, "origin/main");
  assert.deepEqual({ ok: record.run?.ok, command: record.run?.command, line: record.run?.line }, { ok: true, command: COMMAND, line: null });
});

test("a checkout that is current, or behind for less than 10 minutes, runs nothing, and origin is still fetched", async () => {
  const { checkout, pushCommit } = checkoutFixture();
  const current = depsFor(checkout);
  await projectCheckoutPass(current.deps)();
  assert.deepEqual(current.runs, []);
  const at = pushCommit("second");
  const young = depsFor(checkout, { now: at + TEN_MINUTES - 1_000 });
  await projectCheckoutPass(young.deps)();
  assert.deepEqual(young.runs, [], "9 min 59 s behind is within the grace");
  assert.equal((await readRecord(checkout)).fetchedAt, at + TEN_MINUTES - 1_000, "the fetch was recorded");
  assert.notEqual(headOf(checkout), refOf(checkout, "origin/main"), "the fetch moved origin/main, not HEAD");
});

test("a project that declares no beforeTick is not moved, and not fetched", async () => {
  const { checkout, pushCommit } = checkoutFixture();
  const at = pushCommit("second");
  const { deps, runs } = depsFor(checkout, { beforeTick: null, now: at + 2 * TEN_MINUTES });
  await projectCheckoutPass(deps)();
  assert.deepEqual(runs, []);
  assert.equal((await readRecord(checkout)).fetchedAt, null);
});

test("agent-org and atomaut commands resolve to this release's bin.ts, and any other command runs as declared", () => {
  const where = { toolRoot: "/release", nodePath: "/usr/bin/node" };
  assert.deepEqual(argvOf("agent-org primary:update", where), ["/usr/bin/node", "/release/src/bin.ts", "primary:update"]);
  assert.deepEqual(argvOf("atomaut primary:update", where), ["/usr/bin/node", "/release/src/bin.ts", "primary:update"]);
  assert.deepEqual(argvOf("pnpm run primary:update", where), ["pnpm", "run", "primary:update"]);
});

test("a failed run is recorded with its first error line, and is tried again on the next pass even when the checkout is current", async () => {
  const { checkout, pushCommit } = checkoutFixture();
  const at = pushCommit("second");
  const results = [{ status: 1, output: "starting\nerror: could not resolve host\nat the end" }];
  const first = depsFor(checkout, { now: at + TEN_MINUTES, results });
  await projectCheckoutPass(first.deps)();
  const failed = (await readRecord(checkout)).run;
  assert.deepEqual({ ok: failed?.ok, line: failed?.line }, { ok: false, line: "exited 1: error: could not resolve host" });
  ask(checkout, "checkout", "--quiet", "--detach", "origin/main");
  const second = depsFor(checkout, { now: at + 1_000 });
  await projectCheckoutPass(second.deps)();
  assert.equal(second.runs.length, 1, "current, but the last run failed");
  assert.equal((await readRecord(checkout)).run?.ok, true);
  const third = depsFor(checkout, { now: at + 2_000 });
  await projectCheckoutPass(third.deps)();
  assert.deepEqual(third.runs, [], "the run that worked ended the retries");
});

test("a detached HEAD that holds commits origin lacks is left where it is, and the reason is recorded", async () => {
  const { checkout, pushCommit } = checkoutFixture();
  ask(checkout, "commit", "--quiet", "--allow-empty", "-m", "local work");
  const local = headOf(checkout);
  const at = pushCommit("second");
  const { deps, runs } = depsFor(checkout, { now: at + TEN_MINUTES });
  await projectCheckoutPass(deps)();
  assert.deepEqual(runs, []);
  assert.equal(headOf(checkout), local);
  const run = (await readRecord(checkout)).run;
  assert.equal(run?.ok, false);
  assert.match(run?.line ?? "", /stood aside: HEAD is detached and holds 1 commit that origin\/main does not/);
});

test("a fetch that fails is recorded and runs nothing", async () => {
  const { checkout } = checkoutFixture();
  ask(checkout, "remote", "set-url", "origin", "/nowhere/gone.git");
  const { deps, runs } = depsFor(checkout, { now: Date.now() + 2 * TEN_MINUTES });
  await projectCheckoutPass(deps)();
  assert.deepEqual(runs, []);
  assert.match((await readRecord(checkout)).fetchError ?? "", /./);
});

test("a project whose command cannot be started is said, and the next project still goes", async () => {
  const broken = checkoutFixture();
  const fine = checkoutFixture();
  const at = Math.max(broken.pushCommit("second"), fine.pushCommit("second"));
  const { deps, runs, said } = depsFor(fine.checkout, { now: at + TEN_MINUTES });
  const both: MoverDeps = {
    ...deps,
    projects: () => [{ id: "broken", checkout: broken.checkout, beforeTick: COMMAND }, ...deps.projects()],
    run: (cwd, argv) => (cwd === broken.checkout ? Promise.reject(new Error("spawn ENOENT\nmore")) : deps.run(cwd, argv)),
  };
  await projectCheckoutPass(both)();
  assert.deepEqual(said, ["project-checkout: broken: spawn ENOENT"]);
  assert.equal(runs.length, 1, "the second project was moved");
});

test("a fetch that fails stops the pass there, though the last run failed", async () => {
  const { checkout, pushCommit } = checkoutFixture();
  const at = pushCommit("second");
  await projectCheckoutPass(depsFor(checkout, { now: at + TEN_MINUTES, results: [{ status: 1, output: "error" }] }).deps)();
  ask(checkout, "remote", "set-url", "origin", "/nowhere/gone.git");
  const { deps, runs, said } = depsFor(checkout, { now: at + TEN_MINUTES });
  await projectCheckoutPass(deps)();
  assert.deepEqual([runs, said], [[], []]);
});
