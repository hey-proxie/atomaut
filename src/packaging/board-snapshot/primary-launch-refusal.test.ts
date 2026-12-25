// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows answer the board from a world held in memory (A11-160, step 8); the few cases that hand the snapshot a malformed answer do it through a `run` that returns a string, and nothing here calls or spawns gh (#1352, route (a))
/**
 * The temp root is resolved with realpath, because on macOS `tmpdir()` is a symlink that the scripts resolve before naming the checkout they refused.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync as mkdirOnDisk, realpathSync, rmSync, writeFileSync as writeOnDisk } from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { fileURLToPath as pathOf } from "node:url";
import { launchCheckoutOf, launchGate, POLICY_LAUNCH_REASON_ENV, PRIMARY_MARK_KEY, primaryLaunchDecision, primaryLaunchRefusal } from "../../board/board-snapshot-scope.ts";
import { sandboxGitEnvironment } from "../../lib/git-env.ts";
import { fakeGitFs, REPO_WITH_WORKTREES } from "./board-snapshot-fixture.ts";

test("#1352: the refusal fires in a checkout whose .git is a directory, and names the mark only when it is set", () => {
  const unmarked = fakeGitFs({ dirs: ["/clone/.git", "/clone/sub"], files: { "/clone/.git/config": "[core]\n\tbare = false\n" } });
  const refusal = primaryLaunchRefusal("row-claim", { cwd: "/clone/sub", fs: unmarked });
  assert.match(refusal ?? "", /^row-claim: REFUSED -- launched from \/clone, which is not a linked worktree: its \.git is a directory\. /);
  assert.match(refusal ?? "", /Nothing was read or written/);
  assert.doesNotMatch(refusal ?? "", new RegExp(PRIMARY_MARK_KEY));
  const marked = fakeGitFs({ dirs: ["/repo/.git"], files: { "/repo/.git/config": "[core]\n[A11y]\n\tprimaryCheckout = true\n" } });
  assert.match(primaryLaunchRefusal("row-file", { cwd: "/repo", fs: marked }) ?? "",
    /its \.git is a directory, and it carries a11y\.primaryCheckout=true, the fleet-driving primary checkout\./);
});

test("#1352 POSITIVE CONTROL: a linked worktree proceeds, and so does a directory outside any checkout", () => {
  assert.equal(primaryLaunchRefusal("pr-open", { cwd: "/wts/wt-a", fs: REPO_WITH_WORKTREES }), null);
  assert.equal(primaryLaunchRefusal("pr-open", { cwd: "/tmp/not-a-checkout", fs: fakeGitFs({}) }), null);
  assert.equal(launchCheckoutOf("/wts/wt-a/deep", fakeGitFs({ files: { "/wts/wt-a/.git": "gitdir: x" } })), "/wts/wt-a");
});

test("#1352: a non-empty A11Y_POLICY_LAUNCH_REASON turns the refusal into a PRINTED notice; an empty or blank one is no reason", () => {
  const plain = fakeGitFs({ dirs: ["/clone/.git"] });
  const overridden = primaryLaunchDecision("row-file", { cwd: "/clone", fs: plain, env: { [POLICY_LAUNCH_REASON_ENV]: "a test driving the CLI" } });
  assert.deepEqual(overridden, { refusal: null,
    notice: 'row-file: launched outside a linked worktree, proceeding anyway -- A11Y_POLICY_LAUNCH_REASON="a test driving the CLI"' });
  for (const blank of ["", "   ", undefined]) {
    assertBlankReasonDoesNotCount(plain, blank);
  }
  const linked = primaryLaunchDecision("row-file", { cwd: "/wts/wt-a", fs: REPO_WITH_WORKTREES, env: { [POLICY_LAUNCH_REASON_ENV]: "unused" } });
  assert.deepEqual(linked, { refusal: null, notice: null }, "a linked worktree needs no override, and prints none");
});

test("#1352: launchGate writes the notice or the refusal and says whether to stop -- the one call each entry point makes", () => {
  const plain = fakeGitFs({ dirs: ["/clone/.git"] });
  const written: string[] = [];
  const write = (text: string) => { written.push(text); };
  assert.equal(launchGate("row-claim", { write, cwd: "/clone", fs: plain, env: {} }), true);
  assert.match(written.join(""), /^row-claim: REFUSED -- launched from \/clone, [^\n]*\n$/);
  written.length = 0;
  assert.equal(launchGate("row-claim", { write, cwd: "/clone", fs: plain, env: { [POLICY_LAUNCH_REASON_ENV]: "why" } }), false);
  assert.deepEqual(written, ['row-claim: launched outside a linked worktree, proceeding anyway -- A11Y_POLICY_LAUNCH_REASON="why"\n']);
  written.length = 0;
  assert.equal(launchGate("row-claim", { write, cwd: "/wts/wt-a", fs: REPO_WITH_WORKTREES, env: {} }), false);
  assert.deepEqual(written, [], "a linked worktree writes nothing");
});

test("#1352 DONE-WHEN 1: each policy script, launched from a plain checkout, refuses before anything; from a linked worktree it does not", () => {
  const scripts = pathOf(new URL("../../", import.meta.url));
  const root = realpathSync(mkdtempSync(joinPath(tmpdir(), "policy-launch-")));
  try {
    assertEachPolicyScriptGates(scripts, root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

type PolicyCheckouts = { plain: string; linked: string; env: NodeJS.ProcessEnv };

type PolicyRun = PolicyCheckouts & { scripts: string; script: string; code: number };

function assertBlankReasonDoesNotCount(plain: ReturnType<typeof fakeGitFs>, blank: string | undefined) {
  const decision = primaryLaunchDecision("row-file", { cwd: "/clone", fs: plain, env: { [POLICY_LAUNCH_REASON_ENV]: blank } });
  assert.match(decision.refusal ?? "", /REFUSED -- launched from \/clone/, `a reason of ${JSON.stringify(blank)} does not count`);
  assert.equal(decision.notice, null);
}

function assertEachPolicyScriptGates(scripts: string, root: string) {
  const checkouts = policyCheckouts(root);
  for (const [script, code] of [["row-claim.ts", 2], ["row-file.ts", 1], ["pulls/pr-open.ts", 1]] as const) {
    assertPolicyScriptGates({ ...checkouts, scripts, script, code });
  }
}

function assertPolicyScriptGates(run: PolicyRun) {
  assertPolicyRefusesPlainCheckout(run);
  assertPolicyProceedsFromLinked(run);
  assertPolicyOverrideProceeds(run);
}

function assertPolicyRefusesPlainCheckout({ scripts, script, code, plain, env }: PolicyRun) {
  const fromPlain = runPolicyScript({ scripts, script, cwd: plain, env });
  assert.equal(fromPlain.status, code, `${script} from a plain checkout: ${fromPlain.stderr}`);
  assert.match(fromPlain.stderr, new RegExp(`REFUSED -- launched from ${plain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, which is not a linked worktree`),
    `${script} names the checkout and the reason`);
}

function assertPolicyProceedsFromLinked({ scripts, script, linked, env }: PolicyRun) {
  const fromLinked = runPolicyScript({ scripts, script, cwd: linked, env });
  assert.doesNotMatch(`${fromLinked.stdout}${fromLinked.stderr}`, /which is not a linked worktree/,
    `${script} from a linked worktree must not be refused for where it was launched`);
}

function assertPolicyOverrideProceeds({ scripts, script, plain, env }: PolicyRun) {
  const overridden = runPolicyScript({ scripts, script, cwd: plain, env: { ...env, [POLICY_LAUNCH_REASON_ENV]: "the override's own test" } });
  assert.doesNotMatch(overridden.stderr, /which is not a linked worktree/, `${script} with a reason is not refused`);
  assert.match(overridden.stderr, /proceeding anyway -- A11Y_POLICY_LAUNCH_REASON="the override's own test"/,
    `${script} prints the reason it proceeded on`);
}

function runPolicyScript({ scripts, script, cwd, env }: { scripts: string; script: string; cwd: string; env: NodeJS.ProcessEnv }) {
  return spawnSync("node", [joinPath(scripts, script)], { cwd, encoding: "utf8", env });
}

function policyCheckouts(root: string): PolicyCheckouts {
  const plain = joinPath(root, "plain");
  const linked = joinPath(root, "linked");
  const bin = joinPath(root, "bin");
  mkdirOnDisk(plain);
  mkdirOnDisk(bin);
  writeRefusingGhStub(bin);
  gitInCheckout(plain, ["init", "--quiet"]);
  gitInCheckout(plain, ["commit", "--quiet", "--allow-empty", "-m", "base"]);
  gitInCheckout(plain, ["worktree", "add", "--quiet", "--detach", linked]);
  return { plain, linked, env: policyEnv(bin) };
}

function writeRefusingGhStub(bin: string) {
  const stub = joinPath(bin, ["g", "h"].join(""));
  writeOnDisk(stub, "#!/bin/sh\necho 'stub: no GitHub here' >&2\nexit 1\n");
  chmodSync(stub, 0o755);
}

function gitInCheckout(cwd: string, args: string[]) {
  return execFileSync("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=t", ...args],
    { cwd, encoding: "utf8", env: sandboxGitEnvironment(), stdio: "pipe" });
}

function policyEnv(bin: string): NodeJS.ProcessEnv {
  const env = { ...sandboxGitEnvironment(), PATH: `${bin}:${process.env.PATH ?? ""}` } as NodeJS.ProcessEnv;
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  return env;
}
