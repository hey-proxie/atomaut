/**
 * HEY-224: `primary:update` moves the primary of the repository it is run in (or one named with `--repo=`), and needs no `ATOMAUT_HOST`.
 *
 * On agents, a ticket run's shell has no `ATOMAUT_HOST`, and the file imported `project-config.ts`, which resolves the project as it loads and threw
 * before the command read its argv. With `ATOMAUT_HOST` set it moved the host's primary project (a11y-witness) whatever repository it was run in, so
 * control's primary stayed stale.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { primaryToUpdate } from "../update-primary.ts";

const SCRIPT = fileURLToPath(new URL("../update-primary.ts", import.meta.url));

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: sandboxGitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** Builds the world, runs `body` in it, and removes it. */
function inTwoPrimaries(body: (world: ReturnType<typeof twoPrimaries>) => void) {
  const world = twoPrimaries();
  try {
    body(world);
  } finally {
    rmSync(world.base, { recursive: true, force: true });
  }
}

/** Runs `body` with a fresh directory made from `prefix`, and removes it. */
function inTempDir(prefix: string, body: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Two primaries on one host, each behind its origin, a linked worktree of each, and the host file naming both (`witness` is its primary project). */
function twoPrimaries() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "primary-update-repo-")));
  const witness = repositoryBehindItsOrigin(base, "witness");
  const control = repositoryBehindItsOrigin(base, "control");
  const worktreeOf = (primary: string, name: string) => {
    const path = join(base, "worktrees", name);
    git(primary, "worktree", "add", "-q", "--detach", path);
    return path;
  };
  const host = join(base, "host.json");
  writeFileSync(host, JSON.stringify({ primary: "witness", projects: [{ id: "witness", checkout: witness.primary }],
    clones: { witness: witness.primary, control: control.primary } }));
  return { base, host, witness, control, controlWorktree: worktreeOf(control.primary, "control"), witnessWorktree: worktreeOf(witness.primary, "witness") };
}

/** A bare origin named `name` under `base` with one commit on `main`, its primary clone, and then one more commit on the origin: the clone is one behind. */
function repositoryBehindItsOrigin(base: string, name: string) {
  const origin = join(base, `${name}.git`);
  const primary = join(base, "repos", name);
  const seed = join(base, "seed", name);
  git(base, "init", "--bare", "-q", "-b", "main", origin);
  mkdirSync(seed, { recursive: true });
  git(seed, "init", "-q", "-b", "main");
  git(seed, "config", "user.email", "t@example.com");
  git(seed, "config", "user.name", "t");
  writeFileSync(join(seed, "a.txt"), "1");
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "one");
  git(seed, "remote", "add", "origin", origin);
  git(seed, "push", "-q", "origin", "main");
  git(base, "clone", "-q", origin, primary);
  git(primary, "checkout", "-q", "--detach", "origin/main");
  writeFileSync(join(seed, "a.txt"), "2");
  git(seed, "commit", "-q", "-am", "two");
  git(seed, "push", "-q", "origin", "main");
  return { primary, newest: git(seed, "rev-parse", "HEAD"), stale: git(primary, "rev-parse", "HEAD") };
}

/** Runs the command with `args` in `cwd`, its environment the shell's with `env` laid over it (`undefined` removes a variable). */
function run(cwd: string, args: string[], env: Record<string, string | undefined>) {
  const child: Record<string, string | undefined> = { ...process.env, ...env };
  for (const [key, value] of Object.entries(child)) if (value === undefined) delete child[key];
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env: child as NodeJS.ProcessEnv, encoding: "utf8", timeout: 60_000 });
}

test("a ticket run with no ATOMAUT_HOST updates the repository it is run in", () => {
  inTwoPrimaries((world) => {
    const result = run(world.controlWorktree, [], { ATOMAUT_HOST: undefined, ATOMAUT_TICKET_HOST: world.host });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`primary:update: ${world.control.primary}\\n`));
    assert.match(result.stdout, /primary checkout detached at origin\/main \([0-9a-f]{40}\)/);
    assert.equal(git(world.control.primary, "rev-parse", "HEAD"), world.control.newest, "control's primary is at control's origin/main");
    assert.equal(git(world.witness.primary, "rev-parse", "HEAD"), world.witness.stale, "witness's primary, the host's primary project, did not move");
  });
});

test("two primaries on one host: running it in control updates control only, and with ATOMAUT_HOST naming the host too", () => {
  inTwoPrimaries((world) => {
    const result = run(world.controlWorktree, [], { ATOMAUT_HOST: world.host, ATOMAUT_TICKET_HOST: world.host });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(git(world.control.primary, "rev-parse", "HEAD"), world.control.newest);
    assert.equal(git(world.witness.primary, "rev-parse", "HEAD"), world.witness.stale);
  });
});

test("--repo=control from witness's worktree updates control only", () => {
  inTwoPrimaries((world) => {
    const result = run(world.witnessWorktree, ["--repo=control"], { ATOMAUT_HOST: undefined, ATOMAUT_TICKET_HOST: world.host });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(git(world.control.primary, "rev-parse", "HEAD"), world.control.newest);
    assert.equal(git(world.witness.primary, "rev-parse", "HEAD"), world.witness.stale);
  });
});

test("an unknown --repo refuses, naming the host file and the names it holds, and moves nothing", () => {
  inTwoPrimaries((world) => {
    const result = run(world.controlWorktree, ["--repo=nope"], { ATOMAUT_HOST: undefined, ATOMAUT_TICKET_HOST: world.host });
    assert.notEqual(result.status, 0);
    assert.ok(result.stderr.includes(world.host), result.stderr);
    assert.match(result.stderr, /holds: witness, control/);
    assert.equal(git(world.control.primary, "rev-parse", "HEAD"), world.control.stale);
    assert.equal(git(world.witness.primary, "rev-parse", "HEAD"), world.witness.stale);
  });
});

test("the module loads without a project: a bad flag is refused by the flag check, and the host-primary fallback is the project-config refusal", () => {
  inTempDir("primary-update-outside-", (dir) => {
    const outside = realpathSync(dir);
    const env = { ATOMAUT_HOST: undefined, ATOMAUT_TICKET_HOST: undefined };
    const flag = run(outside, ["--nonsense"], env);
    assert.equal(flag.status, 2, flag.stderr);
    assert.match(flag.stderr, /unknown flag --nonsense/);
    const fallback = run(outside, [], env);
    assert.notEqual(fallback.status, 0);
    assert.match(fallback.stderr, /ProjectDeclarationRefusal[^\n]*ATOMAUT_HOST/);
  });
});

/** `primaryToUpdate` with git and the host file stubbed, `seams` laid over the defaults. */
const answer = (seams: Partial<Parameters<typeof primaryToUpdate>[0]>) => primaryToUpdate({
  argv: [], env: {}, cwd: "/work/control-wt", git: () => "/repos/control/.git\n", readHost: () => null, homeCheckout: async () => "/repos/host-primary", ...seams });
const HOST = { clones: { control: "/repos/control", witness: "/repos/witness" }, projects: [{ id: "row-repo", checkout: "/repos/row" }] };

test("primaryToUpdate: --repo reads the clones map first, then projects[].id", async () => {
  const readHost = (path: string) => (path === "/h/host.json" ? HOST : null);
  const env = { ATOMAUT_TICKET_HOST: "/h/host.json" };
  assert.equal(await answer({ argv: ["--repo=witness"], env, readHost }), "/repos/witness");
  assert.equal(await answer({ argv: ["--repo=row-repo"], env, readHost }), "/repos/row");
});

test("primaryToUpdate: --repo reads ATOMAUT_TICKET_HOST in preference to ATOMAUT_HOST, and ATOMAUT_HOST when it is the only one", async () => {
  const read: string[] = [];
  const readHost = (path: string) => { read.push(path); return HOST; };
  await answer({ argv: ["--repo=control"], env: { ATOMAUT_TICKET_HOST: "/ticket/host.json", ATOMAUT_HOST: "/live/host.json" }, readHost });
  await answer({ argv: ["--repo=control"], env: { ATOMAUT_HOST: "/live/host.json" }, readHost });
  assert.deepEqual(read, ["/ticket/host.json", "/live/host.json"]);
});

test("primaryToUpdate: an unknown name, and an unreadable host file, refuse", async () => {
  await assert.rejects(answer({ argv: ["--repo=nope"], env: { ATOMAUT_TICKET_HOST: "/h/host.json" }, readHost: () => HOST }),
    /\/h\/host\.json names no such repository\. It holds: control, witness, row-repo/);
  await assert.rejects(answer({ argv: ["--repo=control"], env: { ATOMAUT_TICKET_HOST: "/h/missing.json" } }), /\/h\/missing\.json cannot be read/);
});

test("primaryToUpdate: without --repo, cwd in a worktree answers the primary clone and reads no host file", async () => {
  const asked: string[][] = [];
  const root = await answer({ git: (args, cwd) => { asked.push([cwd, ...args]); return "/repos/control/.git\n"; }, readHost: () => { throw new Error("read a host file"); } });
  assert.equal(root, "/repos/control");
  assert.deepEqual(asked, [["/work/control-wt", "rev-parse", "--path-format=absolute", "--git-common-dir"]]);
});

test("primaryToUpdate: cwd in no repository falls back to the host's primary, and any other git failure is not swallowed", async () => {
  const notARepository = Object.assign(new Error("not a git repository"), { status: 128 });
  assert.equal(await answer({ git: () => { throw notARepository; } }), "/repos/host-primary");
  await assert.rejects(answer({ git: () => { throw Object.assign(new Error("git is broken"), { status: 1 }); } }), /git is broken/);
});

test("primaryToUpdate: a git directory that is not a checkout's .git is refused, not guessed at", async () => {
  await assert.rejects(answer({ git: () => "/srv/control.git\n" }), /pass --repo=<name>/);
});
