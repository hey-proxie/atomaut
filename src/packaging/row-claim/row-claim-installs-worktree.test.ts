// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` is never reached: every claim is handed a fake `claim`, and git is the in-memory one (`claim-git.e2e.test.ts` holds it to real git).
/**
 * agent-org#871 (a11ign#4957 cause 2; replaces #851): A WORKTREE THE CLAIM MAKES IS PROVISIONED FROM THE COMMITTED PNPM LOCKFILE.
 *
 * `row-claim claim --branch --worktree` ran `git worktree add` and nothing else, so a fresh worker's Acceptance (`node --test`, `rstest`) found no
 * `node_modules` and exited 1 before it tested anything (agent-org#816 stopped on exactly that). What is pinned, each over the in-memory git
 * and its `worktree add`, with the install and the probe's `node` replaced by a recording `exec`:
 *   - POSITIVE CONTROL: a repository that commits `pnpm-lock.yaml` is installed in -- ONE `pnpm install --frozen-lockfile --ignore-scripts`, run in
 *     the tree the claim made, after the claim was recorded -- then probed, and the claim's line says `installed`. A mutation that skips the install
 *     turns this red;
 *   - the same install that leaves no `node_modules/.bin/rstest` (the lock removed from what it installed) is `not ready: ...` BY NAME;
 *   - a repository with no lockfile is claimed exactly as before: no install, no `install` on the result, the line unchanged;
 *   - a tree that already has `node_modules` is not installed over;
 *   - a failing install leaves the claim made and says so, with the first error line, in the claim's line;
 *   - a claim that is refused installs nothing, and an adopted tree (which holds somebody's work) is not installed in;
 *   - the CLI hands the result's `install` to `claimLineFor`, so the word reaches the worker.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { claimLineFor, claimWithWorktree } from "../../row-claim-program.ts";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";
import type { ClaimTreeDependencies } from "../../row-claim.types.ts";
import type { ClaimInScenario, Exec, InstallOutcome, RecordedCommand, RecorderOptions, RepositoryOptions } from "./row-claim-installs-worktree.types.ts";

const ROW = 871;
const SESSION = "worker-agent-org-871";
const BRANCH = "agent/an-agent-org-worktree-is-provisioned-871";

const memory = memoryClaimGit();
const git = memory.git;

/**
 * Claims row 871 in `fx`'s checkout, the way the CLI does (`clone` + a relative worktree), with the claim and `npm` replaced by recorders.
 * The stamp is the claim's last act on the tree before the install, so a `node_modules` made there is one the tree had when the install looked.
 * @param fx the repository the claim is made in
 * @param options the fakes and settings of the claim
 * @param options.exec the command runner that stands in for the install and the probe
 * @param options.claimed whether the claim is made
 * @param options.order the list the steps are recorded into, in order
 * @param options.stamp what marks the tree before the install
 */
function claimIn(fx: ReturnType<typeof repository>, { exec, claimed = true, order = [] as string[], stamp }: ClaimInScenario) {
  const claim = ((_n: number, _s: string, dependencies: ClaimTreeDependencies) => {
    order.push("claim");
    return claimed ? { claimed: true, statusMoved: true, seen: dependencies.worktree } : { claimed: false, reason: "lost the race" };
  }) as never;
  return claimWithWorktree(ROW, SESSION, { branch: BRANCH, worktree: "../wt-871", clone: fx.checkout, claim, stamp: stamp ?? (() => {}), exec,
    owner: () => null, run: memory.run(fx.checkout) });
}

const PACKAGE_JSON = "{\"name\":\"probe\",\"version\":\"0.0.0\"}\n";

/** A checkout with an origin holding `main`, committing `pnpm-lock.yaml` only when `lockfile` is true. */
function repository({ lockfile = true }: RepositoryOptions = {}) {
  const directory = mkdtempSync(resolve(tmpdir(), "row-claim-installs-"));
  const checkout = resolve(directory, "checkout");
  memory.clone(checkout, lockfile ? { "package.json": PACKAGE_JSON, "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" } : { "package.json": PACKAGE_JSON });
  return { dir: directory, checkout, tree: resolve(directory, "wt-871") };
}

function withRepository(options: Parameters<typeof repository>[0], check: (fx: ReturnType<typeof repository>) => void): void {
  const fx = repository(options);
  try {
    check(fx);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
}

/**
 * A fake `exec`: the install is the call whose argv names `install`, the probe is the one that runs `node --test`. A successful install makes
 * `node_modules/.bin/rstest` in the tree (as the real one does) unless `bin` is false; the probe's `node` is never really run.
 * @param calls the list each command run is recorded into
 * @param options the failure to raise on the install, whether the install leaves its binary, and the list each step is recorded into
 * @param options.order the list each step is recorded into, as `install` or `probe`
 * @param options.fail the error the install raises, if any
 * @param options.bin whether the install leaves `node_modules/.bin/rstest`
 */
const recorder = (calls: RecordedCommand[], { order = [], fail, bin = true }: RecorderOptions = {}): Exec =>
  (command, arguments_, { cwd }) => {
    const isInstall = arguments_.includes("install");
    order.push(isInstall ? "install" : "probe");
    calls.push({ cmd: command, args: arguments_, cwd });
    if (isInstall && fail) throw fail;
    if (isInstall && bin) {
      mkdirSync(resolve(cwd, "node_modules", ".bin"), { recursive: true });
      writeFileSync(resolve(cwd, "node_modules", ".bin", "rstest"), "");
    }
    return "";
  };

test("POSITIVE CONTROL: a claim that makes a worktree of a repository with a lockfile runs `pnpm install --frozen-lockfile --ignore-scripts` IN that tree, after the claim, probes it and says `installed`", () => {
  withRepository({}, (fx) => {
    const calls: Parameters<typeof recorder>[0] = [];
    const order: string[] = [];
    const result = claimIn(fx, { exec: recorder(calls, { order }), order });
    assert.equal(result.claimed, true);
    const [install, probe] = calls;
    assert.equal(calls.length, 2, "the install, then the probe");
    assert.deepEqual(install.args.slice(-3), ["install", "--frozen-lockfile", "--ignore-scripts"], "ONE frozen install, ignoring scripts");
    assert.equal(install.cwd, fx.tree, "in the tree the claim made");
    assert.deepEqual(probe.args.slice(0, 1), ["--test"], "the probe is a `node --test` file");
    assert.equal(probe.cwd, fx.tree);
    assert.deepEqual(order, ["claim", "install", "probe"], "the install is after the claim, so a failure of it can never take the row back");
    assert.match(git(fx.checkout, "worktree", "list", "--porcelain"), new RegExp(String.raw`worktree ${fx.tree}\n`), "the tree it ran in is the worktree the claim made");
    assert.equal((result as InstallOutcome).install, "installed");
    const line = claimLineFor("claim", { issueNumber: ROW, mySession: SESSION }, { branch: BRANCH, worktree: fx.tree, install: (result as InstallOutcome).install });
    assert.match(line, / \/ worktree .* \/ installed$/, "and the claim's own line says so");
  });
});

test("a repository with no lockfile is claimed exactly as before: no install, nothing on the result, the line unchanged", () => {
  withRepository({ lockfile: false }, (fx) => {
    const calls: Parameters<typeof recorder>[0] = [];
    const result = claimIn(fx, { exec: recorder(calls) });
    assert.equal(result.claimed, true);
    assert.deepEqual(calls, []);
    assert.equal("install" in result, false);
    assert.equal(claimLineFor("claim", { issueNumber: ROW, mySession: SESSION }, { branch: BRANCH, worktree: fx.tree }), claimLineFor("claim", { issueNumber: ROW, mySession: SESSION }, { branch: BRANCH, worktree: fx.tree, install: undefined }));
    assert.doesNotMatch(claimLineFor("claim", { issueNumber: ROW, mySession: SESSION }, { branch: BRANCH, worktree: fx.tree }), / \/ install(ed| failed)/);
  });
});

test("a tree that already has `node_modules` is not installed over, ", () => {
  withRepository({}, (fx) => {
    const calls: Parameters<typeof recorder>[0] = [];
    const result = claimIn(fx, { exec: recorder(calls), stamp: (worktree) => mkdirSync(resolve(worktree, "node_modules")) });
    assert.equal(result.claimed, true);
    assert.deepEqual(calls, []);
    assert.equal("install" in result, false);
  });
});

test("a FAILING install leaves the claim made and says so, with the first error line, in the claim's line", () => {
  withRepository({}, (fx) => {
    const failure = Object.assign(new Error("Command failed: pnpm install --frozen-lockfile --ignore-scripts"), {
      stderr: "WARN deprecated thing@1.0.0: old\n ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with \"frozen-lockfile\"\n",
    });
    const result = claimIn(fx, { exec: recorder([], { fail: failure }) });
    assert.equal(result.claimed, true, "the row is still the worker's");
    const install = (result as InstallOutcome).install;
    assert.equal(install, "install failed: ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with \"frozen-lockfile\"", "the first ERROR line, not the warning before it");
    const line = claimLineFor("claim", { issueNumber: ROW, mySession: SESSION }, { branch: BRANCH, worktree: fx.tree, install });
    assert.match(line, /^STARTED -- #871 is now in-progress \/ session:worker-agent-org-871 \/ started .* \/ install failed: ERR_PNPM_OUTDATED_LOCKFILE .*$/);
    assert.equal(line.split("\n").length, 1, "one line");
  });
});

test("an install that leaves no `rstest` binary is `not ready:` and names it; a probe that fails says so; the claim stands either way", () => {
  withRepository({}, (fx) => {
    const result = claimIn(fx, { exec: recorder([], { bin: false }) });
    assert.equal(result.claimed, true, "the row is still the worker's");
    assert.equal((result as InstallOutcome).install, "not ready: node_modules/.bin/rstest is missing");
    assert.match(claimLineFor("claim", { issueNumber: ROW, mySession: SESSION }, { branch: BRANCH, worktree: fx.tree, install: "not ready: node_modules/.bin/rstest is missing" }), / \/ not ready: node_modules\/\.bin\/rstest is missing$/);
  });
  withRepository({}, (broken) => {
    const base = recorder([]);
    const exec: Exec = (command, arguments_, where) => {
      base(command, arguments_, where);
      if (!arguments_.includes("install")) throw Object.assign(new Error("probe failed"), { stderr: "SyntaxError: boom\n" });
      return "";
    };
    const result = claimIn(broken, { exec });
    assert.equal(result.claimed, true);
    assert.equal((result as InstallOutcome).install, "not ready: `node --test` did not run: SyntaxError: boom");
    assert.deepEqual(readdirSync(broken.tree).includes("ready.test.mjs"), false, "the probe file is never left in the tree");
  });
});

test("a failure with no stderr (a timeout, `pnpm` missing) is still a line: the message's first line", () => {
  withRepository({}, (fx) => {
    const spawnFailure = Object.assign(new Error("spawnSync pnpm ENOENT"), { code: "ENOENT" });
    const result = claimIn(fx, { exec: recorder([], { fail: spawnFailure }) });
    assert.equal(result.claimed, true);
    assert.equal((result as InstallOutcome).install, "install failed: spawnSync pnpm ENOENT");
  });
});

test("a claim that is REFUSED installs nothing, and an ADOPTED tree (somebody's work) is not installed in", () => {
  withRepository({}, (fx) => {
    const calls: Parameters<typeof recorder>[0] = [];
    const refused = claimIn(fx, { exec: recorder(calls), claimed: false });
    assert.equal(refused.claimed, false);
    assert.deepEqual(calls, [], "the tree was removed with the refusal; there is nothing to install in");
  });
  withRepository({}, (adopted) => {
    const calls: Parameters<typeof recorder>[0] = [];
    git(adopted.checkout, "worktree", "add", "--quiet", "-b", BRANCH, adopted.tree, "origin/main");
    writeFileSync(resolve(adopted.tree, ".claim-owner"), "worker-agent-org-850\n");
    claimWithWorktree(ROW, SESSION, { branch: BRANCH, worktree: adopted.tree, adopt: "worker-agent-org-850", clone: adopted.checkout,
      claim: (() => ({ claimed: true, statusMoved: true })) as never, stamp: () => {}, owner: () => "worker-agent-org-850", exec: recorder(calls), run: memory.run(adopted.checkout) });
    assert.deepEqual(calls, []);
  });
});

test("the CLI hands the claim's `install` to `claimLineFor`, so the word reaches the worker", () => {
  const here = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const source = readFileSync(resolve(here, "row-claim/claim-cli-commands.ts"), "utf8");
  const call = source.match(/claimLineFor\(mode, \{ issueNumber, mySession \}, \{[\s\S]*?\}\);/)?.[0] ?? "";
  assert.ok(/install: \(result as ClaimLineOutcome\)\.install/.test(call), `claimLineFor's call in the CLI hands it the result's install: ${call.slice(0, 300)}`);
});
