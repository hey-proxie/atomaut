/**
 * HEY-224: `primary:update` moves the primary of the repository it is run in (or one named with `--repo=`), and needs no `ATOMAUT_HOST`.
 *
 * On agents, a ticket run's shell has no `ATOMAUT_HOST`, and the file imported `project-config.ts`, which resolves the project as it loads and threw
 * before the command read its argv. With `ATOMAUT_HOST` set it moved the host's primary project (a11y-witness) whatever repository it was run in, so
 * control's primary stayed stale.
 *
 * Which primary is moved is decided here, over an in-memory git (`update-primary-git-memory.test.support.ts`); the command itself is `update-primary-repo.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { moveRequestedPrimary, primaryToUpdate } from "../../update-primary/update-primary-program.ts";
import { commonDirectoryGit, NEWEST, primaryAtStale, primaryGit, STALE } from "./update-primary-git-memory.test.support.ts";
import type { ClonedPrimary, MoveInvocation } from "./update-primary-repository.test.types.ts";

/** Runs the move with `argv` and `env` from the directory `cwd`, over the `witness` and `control` primaries, as the command does. */
function move({ witness, control }: ReturnType<typeof twoPrimaries>, { cwd, argv = [], env }: MoveInvocation) {
  const all = [witness, control];
  const git = commonDirectoryGit({ primaries: new Map(all.map((p) => [p.primary, p.state])), worktrees: new Map(all.map((p) => [p.worktree, p.primary])) });
  return moveRequestedPrimary({ argv, env, cwd, git, moves: (root) => ({ run: primaryGit(present(all.find((p) => p.primary === root), "the primary repository at the root").state), changed: () => [] }) });
}

/** Two primaries on one host, each behind its origin, a worktree of each, and the host file naming both (`witness` is its primary project). The folders are real, since the move reads them. */
function twoPrimaries() {
  const base = realpathSync(temporaryDirectory("primary-update-repo-"));
  const [witness, control] = ["witness", "control"].map((name) => {
    const primary = join(base, "repos", name);
    mkdirSync(join(primary, ".git"), { recursive: true });
    return { primary, worktree: join(base, "worktrees", name), state: primaryAtStale() };
  }) as [ClonedPrimary, ClonedPrimary];
  const host = join(base, "host.json");
  writeFileSync(host, JSON.stringify({ primary: "witness", projects: [{ id: "witness", checkout: witness.primary }], clones: { witness: witness.primary, control: control.primary } }));
  return { host, witness, control };
}

test("two primaries on one host: running it in control updates control only, and with ATOMAUT_HOST naming the host too", async () => {
  const world = twoPrimaries();
  await move(world, { cwd: world.control.worktree, env: { ATOMAUT_HOST: world.host, ATOMAUT_TICKET_HOST: world.host } });
  assert.equal(world.control.state.head, NEWEST);
  assert.equal(world.witness.state.head, STALE);
});

test("--repo=control from witness's worktree updates control only", async () => {
  const world = twoPrimaries();
  await move(world, { cwd: world.witness.worktree, argv: ["--repo=control"], env: { ATOMAUT_HOST: undefined, ATOMAUT_TICKET_HOST: world.host } });
  assert.equal(world.control.state.head, NEWEST);
  assert.equal(world.witness.state.head, STALE);
});

/** `primaryToUpdate` with git and the host file stubbed, `seams` laid over the defaults. */
const answer = (seams: Partial<Parameters<typeof primaryToUpdate>[0]>) => primaryToUpdate({
  argv: [], env: {}, cwd: "/work/control-wt", git: () => "/repos/control/.git\n", readHost: () => null, homeCheckout: async () => "/repos/host-primary", ...seams });
const HOST = { clones: { control: "/repos/control", witness: "/repos/witness" }, projects: [{ id: "row-repo", checkout: "/repos/row" }] };
const readHost = (path: string) => (path === "/h/host.json" ? HOST : null);

test("primaryToUpdate: --repo reads the clones map first, then projects[].id", async () => {
  const environment = { ATOMAUT_TICKET_HOST: "/h/host.json" };
  assert.equal(await answer({ argv: ["--repo=witness"], env: environment, readHost }), "/repos/witness");
  assert.equal(await answer({ argv: ["--repo=row-repo"], env: environment, readHost }), "/repos/row");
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
  const root = await answer({ git: (arguments_, cwd) => { asked.push([cwd, ...arguments_]); return "/repos/control/.git\n"; }, readHost: () => { throw new Error("read a host file"); } });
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
