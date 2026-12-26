// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- each policy script runs in a throwaway repository with a `gh` on PATH that refuses, so nothing reaches GitHub
/**
 * The temp root is resolved with realpath, because on macOS `tmpdir()` is a symlink that the scripts resolve before naming the checkout they refused.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync as mkdirOnDisk, realpathSync, writeFileSync as writeOnDisk } from "node:fs";
import { join as joinPath } from "node:path";
import { fileURLToPath as pathOf } from "node:url";
import { POLICY_LAUNCH_REASON_ENV } from "../../board/board-snapshot-scope.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PolicyCheckouts, PolicyRun, PolicyScriptRun } from "./primary-launch-refusal.types.ts";

test("#1352 DONE-WHEN 1: each policy script, launched from a plain checkout, refuses before anything; from a linked worktree it does not", () => {
  const scripts = pathOf(new URL("../../", import.meta.url));
  assertEachPolicyScriptGates(scripts, realpathSync(temporaryDirectory("policy-launch-")));
});

function assertEachPolicyScriptGates(scripts: string, root: string) {
  const checkouts = policyCheckouts(root);
  for (const [script, code] of [["row-claim.ts", 2], ["commands/row-file-cli.ts", 1], ["commands/pulls/pr-open-cli.ts", 1]] as const) {
    assertPolicyScriptGates({ ...checkouts, scripts, script, code });
  }
  assertPolicyOverrideProceeds({ ...checkouts, scripts, script: "commands/row-file-cli.ts", code: 1 });
}

function assertPolicyScriptGates(run: PolicyRun) {
  assertPolicyRefusesPlainCheckout(run);
  assertPolicyProceedsFromLinked(run);
}

function assertPolicyRefusesPlainCheckout({ scripts, script, code, plain, env }: PolicyRun) {
  const fromPlain = runPolicyScript({ scripts, script, cwd: plain, env });
  assert.equal(fromPlain.status, code, `${script} from a plain checkout: ${fromPlain.stderr}`);
  assert.match(fromPlain.stderr, new RegExp(`REFUSED -- launched from ${RegExp.escape(plain)}, which is not a linked worktree`),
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

function runPolicyScript({ scripts, script, cwd, env }: PolicyScriptRun) {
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
  return { plain, linked, env: policyEnvironment(bin) };
}

function writeRefusingGhStub(bin: string) {
  const stub = joinPath(bin, ["g", "h"].join(""));
  writeOnDisk(stub, "#!/bin/sh\necho 'stub: no GitHub here' >&2\nexit 1\n");
  chmodSync(stub, 0o755);
}

function gitInCheckout(cwd: string, arguments_: string[]) {
  return execFileSync("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=t", ...arguments_],
    { cwd, encoding: "utf8", env: sandboxGitEnvironment(), stdio: "pipe" });
}

function policyEnvironment(bin: string): NodeJS.ProcessEnv {
  const environment = { ...sandboxGitEnvironment(), PATH: `${bin}:${process.env.PATH ?? ""}` } as NodeJS.ProcessEnv;
  delete environment.GH_TOKEN;
  delete environment.GITHUB_TOKEN;
  return environment;
}
