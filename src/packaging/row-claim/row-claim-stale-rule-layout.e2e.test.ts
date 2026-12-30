/**
 * WHAT ONLY A REAL CHECKOUT SHOWS OF THE STALE-RULE GUARD: which tree it compares when it is given nothing, in each layout, and what `git` says of a directory that is no work tree.
 * The rule's decisions are unit-tested in `row-claim-stale-rule.test.ts`.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { workTreeOf } from "../../row-claim/stale-rule-guard/git-comparison.ts";
import { importFresh, removingAfter, setRef, syntheticRepository, TOOL_ROOT } from "./row-claim-stale-rule-fixture.ts";
import type { SyntheticRepository } from "./row-claim-stale-rule-fixture.types.ts";

const GUARD_FILES = ["src/row-claim/stale-rule-guard.ts", "src/row-claim/stale-rule-guard/checkout-copy.ts", "src/row-claim/stale-rule-guard/git-comparison.ts", "src/row-claim/stale-rule-guard/installed-copy.ts", "src/row-claim/stale-rule-guard/rule-files.ts", "src/lib/local-import-closure.ts", "src/lib/blank-comments.ts", "src/lib/blank-comments/code-frames.ts", "src/lib/blank-comments/code-tokens.ts", "src/lib/blank-comments/frame-stack.ts", "src/lib/blank-comments/jsx-frames.ts", "src/lib/blank-comments/scan.ts", "src/lib/blank-comments/token-patterns.ts", "src/lib/git-environment.ts", "src/lib/versions/release-tag.ts"];

const release = (root: string, sha: string, name = "v1.0.0") =>
  execFileSync("git", ["tag", name, sha], { cwd: root, env: sandboxGitEnvironment(), stdio: "pipe" });
const detach = (root: string, sha: string) =>
  execFileSync("git", ["checkout", "--quiet", "--detach", sha], { cwd: root, env: sandboxGitEnvironment(), stdio: "pipe" });

/**
 * Commits `text` to `rule`, points origin/main at it and cuts a release there: a move the checkout is behind on.
 * @param repository the synthetic repository and its commit function
 * @param repository.root the repository's work tree
 * @param repository.commit the function that commits one file and returns its SHA
 * @param rule the rule file the move changes
 */
function releaseMove(repository: SyntheticRepository, rule: string): void {
  const moved = repository.commit(rule, "export const inBuildReason = () => 'B2';\n");
  setRef(repository.root, "refs/remotes/origin/main", moved);
  release(repository.root, moved);
}

/**
 * THE GUARD, AS IT LIVES IN A TOOL CHECKOUT: this repository's own `stale-rule-guard.ts` (and the leaf modules it reaches) committed into a
 * throwaway repository at `<prefix>src/row-claim/`, then IMPORTED FROM THERE, so `import.meta.url` is the fixture's and `staleRuleReason()` is
 * called with no options -- exactly how `row-claim.ts` calls it. A test that passes `repoRoot` or `files` never reaches the layout decision, which
 * is the one #3041 got wrong (the claim of a spawned engineer died on `ENOENT ... /home/agent/packages/agent-org/src/row-claim.ts`).
 * @param prefix the directory the guard is committed under: empty for the standalone layout, `packages/agent-org/` in the monorepo
 */
async function guardInTool(prefix: string) {
  const { root, commit } = syntheticRepository();
  writeGuard(root, prefix);
  const base = commit(`${prefix}src/row-claim.ts`, 'import { inBuildReason } from "./row-claim/own-pr-health-rule.ts";\nexport { inBuildReason };\n');
  setRef(root, "refs/remotes/origin/main", base);
  const guard = await importFresh(join(root, prefix, "src/row-claim/stale-rule-guard.ts"), `fixture=${encodeURIComponent(root)}`);
  return { root, commit, base, guard, rule: `${prefix}src/row-claim/own-pr-health-rule.ts` };
}

/**
 * The guard's own files and the rule beside them, written uncommitted; the commit that adds the entry takes them all, so the fixture costs one commit and not one for each file.
 * @param root the repository
 * @param prefix the directory the guard is put under
 */
function writeGuard(root: string, prefix: string): void {
  const files = GUARD_FILES.map((relativePath): [string, string] => [relativePath, readFileSync(join(TOOL_ROOT, relativePath), "utf8")]);
  for (const [relativePath, text] of [...files, ["src/row-claim/own-pr-health-rule.ts", "export const inBuildReason = () => null;\n"] as [string, string]]) {
    mkdirSync(dirname(join(root, prefix, relativePath)), { recursive: true });
    writeFileSync(join(root, prefix, relativePath), text);
  }
  execFileSync("git", ["add", "-A"], { cwd: root, env: sandboxGitEnvironment(), stdio: "pipe" });
}

test("#3041: a guard in the STANDALONE layout (`<root>/src/row-claim/`) derives its own root and refuses BEHIND, never an ENOENT", async () => {
  const { root, commit, base, guard, rule } = await guardInTool("");
  removingAfter(root, () => {
    assert.equal(guard.staleRuleReason(), null, "POSITIVE CONTROL: origin/main equal to HEAD is the PASS, and it is reachable");
    releaseMove({ root, commit }, rule);
    detach(root, base);

    const reason = guard.staleRuleReason();
    assert.ok(reason, "the checkout is one commit behind on a rule module and must say so");
    assert.match(reason, /1 COMMIT\(S\) BEHIND/);
    assert.match(reason, /src\/row-claim\/own-pr-health-rule\.ts/, "naming what moved");
    assert.doesNotMatch(reason, /ENOENT|packages\/agent-org/, "and nothing of the monorepo's layout");
  });
});

test("#3041: a guard in the MONOREPO layout (`<root>/packages/agent-org/src/row-claim/`) still resolves to the same root and refuses BEHIND", async () => {
  const { root, commit, base, guard, rule } = await guardInTool("packages/agent-org/");
  removingAfter(root, () => {
    assert.equal(guard.staleRuleReason(), null, "the PASS is reachable here too");
    releaseMove({ root, commit }, rule);
    detach(root, base);
    assert.match(guard.staleRuleReason(), /packages\/agent-org\/src\/row-claim\/own-pr-health-rule\.ts/);
  });
});

test("#3041: a directory that is not a git work tree is CANNOT ASK by name, not a Node error", () => {
  const directory = mkdtempSync(join(tmpdir(), "a11y-not-a-tree-"));
  try {
    assert.equal(workTreeOf(directory), null);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

