/**
 * `ticket:worktree`, over the in-memory git (`claim-git.e2e.test.ts` and `claim-git-history.e2e.test.ts` hold it to real git).
 * `worktree-command.e2e.test.ts` runs the command with real git.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { memoryClaimGit } from "../row-claim/claim-git-memory.test.support.ts";
import { parseTicketSettings } from "./settings/settings-parse.ts";
import { main as command, makeWorktree, TICKET_ENV } from "./worktree-command.ts";
import type { Git } from "./worktree-ready/index.types.ts";

const memory = memoryClaimGit();
const gitSync = (cwd: string, ...commandArguments: string[]) => memory.git(cwd, ...commandArguments);
const git: Git = async (cwd, commandArguments) => memory.git(cwd, ...commandArguments);
/**
 * The command with the in-memory git as its git.
 * @param argv the arguments after the command
 * @param environment the environment the worker runs in
 * @param seams the host's seams, which replace the defaults
 */
const main = (argv: string[], environment: Record<string, string>, seams: Parameters<typeof command>[2] = {}) => command(argv, environment, { git, ...seams });
/**
 * The exit code of the command run with `argv`, `environment` and `seams`.
 * @param argv the arguments after the command
 * @param environment the environment the worker runs in
 * @param seams the host's seams, which replace the defaults
 */
const codeOf = async (argv: string[], environment: Record<string, string>, seams: Parameters<typeof command>[2] = {}): Promise<number> => {
  const result = await main(argv, environment, seams);
  return result.code;
};

/** A remote whose `nbf-9` branch holds the step 1 commit a pull request is open on, and the settings and worker environment of a ticket whose branch is `nbf-9`. */
function stepOne() {
  const { settings, remote } = machine();
  remote.commit("nbf-9", {}, { message: "step 1" });
  return { settings, remote, path: join(settings.worktreeRoot, "NBF-9", "repo-a"), env: { [TICKET_ENV.key]: "NBF-9", [TICKET_ENV.branch]: "nbf-9" } };
}

/** A clone of a remote whose default branch is `develop`, and the settings that offer it as `repo-a`. */
function machine() {
  const scratch = realpathSync(temporaryDirectory("ticket-worktree-command-"));
  const clone = join(scratch, "repo-a");
  memory.clone(clone, {});
  const remote = memory.remote(clone);
  remote.commit("develop", {}, { message: "on develop", from: "main" });
  remote.setDefault("develop");
  return { remote, settings: parseTicketSettings({ clones: { "repo-a": clone }, stateDir: join(scratch, "state"), tickets: { worktreeRoot: join(scratch, "tickets") } }) };
}

test("the worker's chosen repository gets a worktree in the ticket's folder on the ticket's branch, and the same one again on a retry", async () => {
  const { settings } = machine();
  const made = await makeWorktree("repo-a", { settings, key: "NBF-1", branch: "nbf-1-fix", git });
  assert.equal(made.path, join(settings.worktreeRoot, "NBF-1", "repo-a"));
  assert.equal(gitSync(made.path, "rev-parse", "--abbrev-ref", "HEAD").trim(), "nbf-1-fix");
  const again = await makeWorktree("repo-a", { settings, key: "NBF-1", branch: "nbf-1-fix", git });
  assert.equal(again.path, made.path, "a retry continues in the earlier run's worktree");
});

test("a retry whose folder the prune removed gets the ticket's branch back, and is told how many commits it holds", async () => {
  const { settings } = machine();
  const environment = { [TICKET_ENV.key]: "NBF-6", [TICKET_ENV.branch]: "nbf-6" };
  const path = join(settings.worktreeRoot, "NBF-6", "repo-a");
  assert.equal(await codeOf(["repo-a"], environment, { settings: () => settings }), 0);
  for (const message of ["first", "second"]) gitSync(path, "commit", "-q", "--allow-empty", "-m", message);
  gitSync(settings.clones["repo-a"], "worktree", "remove", path);
  const again = await main(["repo-a"], environment, { settings: () => settings });
  assert.equal(again.code, 0, again.out);
  assert.equal(again.out, `worktree for repo-a: ${path} (branch nbf-6, reattached: it holds 2 commits not on origin/develop, left by earlier work on this ticket). Read them before you build on them. Work and commit only there.`);
  assert.equal(gitSync(path, "log", "-1", "--format=%s").trim(), "second");
  assert.equal(existsSync(join(settings.stateDir, "tickets", "NBF-6", "stack-base.json")), false, "a reattach records no stack base");
});

test("a reattach names what the branch lacks of its base, and the ref a deleted folder's detached HEAD was kept on", async () => {
  const { settings, remote } = machine();
  const environment = { [TICKET_ENV.key]: "NBF-7", [TICKET_ENV.branch]: "nbf-7" };
  const path = join(settings.worktreeRoot, "NBF-7", "repo-a");
  assert.equal(await codeOf(["repo-a"], environment, { settings: () => settings }), 0);
  gitSync(path, "checkout", "-q", "--detach");
  const head = gitSync(path, "rev-parse", "HEAD").trim();
  rmSync(path, { recursive: true });
  remote.commit("develop", {}, { message: "newer" });
  const again = await main(["repo-a"], environment, { settings: () => settings });
  assert.equal(again.out, `worktree for repo-a: ${path} (branch nbf-7, reattached: it holds 0 commits not on origin/develop, left by earlier work on this ticket, and lacks 1 commit of origin/develop). Read them before you build on them. The detached HEAD of the deleted folder is kept at refs/salvage/detached-${head}. Work and commit only there.`);
});

test("a repository this machine does not have is refused, naming the ones it does and the wrong-repo way out", async () => {
  const { settings } = machine();
  await assert.rejects(makeWorktree("netbox_physical_geometry", { settings, key: "NBF-2", branch: "nbf-2", git }), /not one of this machine's repositories \(repo-a\).*wrong-repo/);
});

test("the host file the pool names wins over an ATOMAUT_HOST the worker's profile sets", async () => {
  const { settings } = machine();
  const directory = temporaryDirectory("ticket-worktree-host-");
  const poolHost = join(directory, "pool-host.json");
  writeFileSync(poolHost, JSON.stringify({ clones: settings.clones, stateDir: settings.stateDir, tickets: { worktreeRoot: settings.worktreeRoot } }));
  const made = await main(["repo-a"], { [TICKET_ENV.key]: "NBF-4", [TICKET_ENV.branch]: "nbf-4", [TICKET_ENV.host]: poolHost, ATOMAUT_HOST: join(directory, "profile-host-that-does-not-exist.json") });
  assert.equal(made.code, 0, made.out);
  assert.ok(made.out.includes(join(settings.worktreeRoot, "NBF-4", "repo-a")));
});

test("the command needs its repository, and the ticket and branch the pool starts the worker with", async () => {
  const { settings } = machine();
  assert.equal(await codeOf([], {}, { settings: () => settings }), 2);
  const unset = await main(["repo-a"], {}, { settings: () => settings });
  assert.equal(unset.code, 2);
  assert.match(unset.out, new RegExp(`${TICKET_ENV.key} and ${TICKET_ENV.branch} are unset`));
  const refused = await main(["nope"], { [TICKET_ENV.key]: "NBF-3", [TICKET_ENV.branch]: "nbf-3" }, { settings: () => settings });
  assert.equal(refused.code, 1);
  assert.match(refused.out, /not one of this machine's repositories/);
});

test("--from makes the ticket's worktree from another branch, and a malformed --from is refused before git runs", async () => {
  const { settings, remote } = machine();
  remote.commit("nbf-1-fit", {}, { message: "on nbf-1-fit" });
  const environment = { [TICKET_ENV.key]: "NBF-2", [TICKET_ENV.branch]: "nbf-2-zoom" };
  const made = await main(["repo-a", "--from", "nbf-1-fit"], environment, { settings: () => settings });
  assert.equal(made.code, 0, made.out);
  assert.match(made.out, /\(branch nbf-2-zoom, from nbf-1-fit\)/);
  assert.equal(gitSync(join(settings.worktreeRoot, "NBF-2", "repo-a"), "log", "-1", "--format=%s").trim(), "on nbf-1-fit");
  for (const argv of [["repo-a", "--from"], ["repo-a", "--from", "--upload-pack=x"], ["repo-a", "--onto", "b"], ["repo-a", "--from", "b", "extra"], ["repo-a", "--step", "2"], ["repo-a", "--from", "b", "--step"], ["repo-a", "--from", "b", "--step", "1"], ["repo-a", "--from", "b", "--step", "two"], ["repo-a", "--from", "b", "--step", "2", "extra"]]) {
    const refused = await main(argv, environment, { settings: () => settings });
    assert.deepEqual([refused.code, refused.out], [2, "usage: ticket:worktree <repo> [--from <branch> [--step <n>]]"], argv.join(" "));
  }
});

test("A11-116: a worktree made from a stacked branch records the commit it was branched at, beside the ticket's files; one made from the default branch records none", async () => {
  const { settings } = machine();
  const environment = { [TICKET_ENV.key]: "NBF-3", [TICKET_ENV.branch]: "nbf-3" };
  const stacked = await main(["repo-a", "--from", "develop"], environment, { settings: () => settings });
  assert.equal(stacked.code, 0, stacked.out);
  const record = join(settings.stateDir, "tickets", "NBF-3", "stack-base.json");
  const sha = gitSync(join(settings.clones["repo-a"]), "rev-parse", "origin/develop").trim();
  assert.deepEqual(JSON.parse(readFileSync(record, "utf8")), { repo: "repo-a", branch: "develop", sha }, "the repository, branch and commit it was branched at");
  const plain = await main(["repo-a"], { [TICKET_ENV.key]: "NBF-4", [TICKET_ENV.branch]: "nbf-4" }, { settings: () => settings });
  assert.equal(plain.code, 0, plain.out);
  assert.equal(existsSync(join(settings.stateDir, "tickets", "NBF-4", "stack-base.json")), false, "no --from, no record");
});

test("HEY-567: --from on a worktree an earlier run made records the base, and a later one keeps the commit first recorded", async () => {
  const { settings, remote, env } = stepOne();
  const record = join(settings.stateDir, "tickets", "NBF-9", "stack-base.json");
  const recorded = () => JSON.parse(readFileSync(record, "utf8"));
  assert.equal(await codeOf(["repo-a"], env, { settings: () => settings }), 0);
  const base = { repo: "repo-a", branch: "develop" };
  const first = remote.head("develop");
  assert.equal(await codeOf(["repo-a", "--from", "develop"], env, { settings: () => settings }), 0);
  assert.deepEqual(recorded(), { ...base, sha: first });
  remote.commit("develop", {}, { message: "moved" });
  assert.equal(await codeOf(["repo-a", "--from", "develop"], env, { settings: () => settings }), 0);
  assert.deepEqual(recorded(), { ...base, sha: first }, "the record says what the tree holds");
  assert.equal(await codeOf(["repo-a", "--from", "nbf-9"], env, { settings: () => settings }), 0);
  assert.deepEqual(recorded(), { repo: "repo-a", branch: "nbf-9", sha: remote.head("nbf-9") }, "another base replaces it");
});

test("A11-557: --from <branch> --step 2 makes <branch>-step-2 from the remote's <branch>, and records what it was branched at", async () => {
  const { settings, remote, env, path } = stepOne();
  const made = await main(["repo-a", "--from", "nbf-9", "--step", "2"], env, { settings: () => settings });
  assert.equal(made.code, 0, made.out);
  assert.match(made.out, /\(branch nbf-9-step-2, from nbf-9\)/);
  assert.equal(gitSync(path, "rev-parse", "--abbrev-ref", "HEAD").trim(), "nbf-9-step-2");
  assert.equal(gitSync(path, "log", "-1", "--format=%s").trim(), "step 1", "made from the lower step's commit");
  const sha = remote.head("nbf-9");
  const record = join(settings.stateDir, "tickets", "NBF-9", "stack-base.json");
  assert.deepEqual(JSON.parse(readFileSync(record, "utf8")), { repo: "repo-a", branch: "nbf-9", sha });
});

test("A11-557: a step branch is the ticket's branch with one step suffix, whether the worker's branch is the ticket's or an earlier step's", async () => {
  const { settings } = stepOne();
  const again = await main(["repo-a", "--from", "nbf-9", "--step", "2"], { [TICKET_ENV.key]: "NBF-9", [TICKET_ENV.branch]: "nbf-9-step-2" }, { settings: () => settings });
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /\(branch nbf-9-step-2, from nbf-9\)/, "the board starts step 2 with its own branch in the environment, which is not doubled");
});

test("A11-557: a step branch that exists is earlier work, and is refused; the same step's worktree is given back on a retry", async () => {
  const { settings, env, path } = stepOne();
  const clone = settings.clones["repo-a"];
  gitSync(clone, "fetch", "-q", "origin", "nbf-9");
  gitSync(clone, "branch", "nbf-9-step-2", "origin/nbf-9");
  const first = await main(["repo-a", "--from", "nbf-9"], env, { settings: () => settings });
  assert.equal(first.code, 0, first.out);
  const refused = await main(["repo-a", "--from", "nbf-9", "--step", "2"], env, { settings: () => settings });
  assert.equal(refused.code, 1);
  assert.match(refused.out, /branch nbf-9-step-2 already exists/);
  assert.equal(gitSync(path, "rev-parse", "--abbrev-ref", "HEAD").trim(), "nbf-9", "nothing was changed");
});

test("A11-557: the retry of a step's worker finds its worktree on the step's branch, and a worktree with uncommitted work is not moved off the lower step", async () => {
  const { settings, env, path } = stepOne();
  const dirty = await main(["repo-a", "--from", "nbf-9"], env, { settings: () => settings });
  assert.equal(dirty.code, 0, dirty.out);
  writeFileSync(join(path, "work.txt"), "not committed\n");
  const refused = await main(["repo-a", "--from", "nbf-9", "--step", "2"], env, { settings: () => settings });
  assert.equal(refused.code, 1);
  assert.match(refused.out, /holds uncommitted work on nbf-9/);
  assert.equal(gitSync(path, "rev-parse", "--abbrev-ref", "HEAD").trim(), "nbf-9");
  gitSync(path, "clean", "-fdq");
  assert.equal(await codeOf(["repo-a", "--from", "nbf-9", "--step", "2"], env, { settings: () => settings }), 0);
  const retry = await main(["repo-a", "--from", "nbf-9", "--step", "2"], env, { settings: () => settings });
  assert.equal(retry.code, 0, retry.out);
  assert.equal(gitSync(path, "rev-parse", "--abbrev-ref", "HEAD").trim(), "nbf-9-step-2");
});

test("A11-557: --from without --step still refuses a worktree that is on that branch, which is not the ticket's own", async () => {
  const { settings, env } = stepOne();
  assert.equal(await codeOf(["repo-a", "--from", "nbf-9"], env, { settings: () => settings }), 0);
  const other = await main(["repo-a", "--from", "nbf-9"], { ...env, [TICKET_ENV.branch]: "nbf-8" }, { settings: () => settings });
  assert.equal(other.code, 1);
  assert.match(other.out, /not this ticket's earlier run/);
});
