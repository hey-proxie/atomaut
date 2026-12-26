/**
 * The two cases of the inventory that only the real git can answer: that no tracked file holds it, and that two branches which each add a call merge clean.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sandboxGitEnv } from "@hey-proxie/toolchain/lib/git-env";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { buildInventory, judgedRoot, render, INVENTORY_PATH } from "./gh-call-inventory.ts";
import type { MergeArrangement, MergeOutcome, MergeRepository } from "./gh-call-inventory.types.ts";

const COMMAND = "gh";

const spawn = (callee: string, arguments_: string[]): string =>
  `${callee}("${COMMAND}", [${arguments_.map((argument) => JSON.stringify(argument)).join(", ")}]);\n`;

test("the inventory is generated and never committed: its path is ignored, no tracked file holds it, and two scans of one tree are byte-identical", () => {
  const root = judgedRoot();
  const ignored = readFileSync(join(root, ".gitignore"), "utf8").split("\n").map((line) => line.trim());
  assert.ok(ignored.includes(INVENTORY_PATH), `.gitignore must list ${INVENTORY_PATH}: a committed copy is rewritten by every pull request that adds a call, and they conflict (a11ign/a11ign#5126)`);
  if (existsSync(join(root, ".git"))) {
    const tracked = execFileSync("git", ["ls-files", "--", INVENTORY_PATH], { cwd: root, encoding: "utf8", env: sandboxGitEnv() });
    assert.equal(tracked.trim(), "", `${INVENTORY_PATH} is tracked: \`git rm --cached\` it; run \`node --import tsx src/packaging/gh-calls/gh-call-inventory.ts\` to read it on demand`);
  }
  const first = render(buildInventory(root));
  assert.equal(first, render(buildInventory(root)));
  assert.equal(JSON.parse(first).generatedBy, "src/packaging/gh-calls/gh-call-inventory.ts");
});

/**
 * Two branches off one base each ADD a call in a file of their own, and are merged into `main` in each order. `committed` is the arrangement this file
 * replaced: the inventory is a tracked file, regenerated on each branch the way the old test told a pull request to. Returns whether each order merged clean.
 * @param given the arrangement to test
 * @param given.committed whether the inventory is a tracked file regenerated on each branch
 */
function mergesInBothOrders({ committed }: MergeArrangement): MergeOutcome {
  const root = tree({
    ".gitignore": committed ? "" : `${INVENTORY_PATH}\n`,
    "src/base.ts": spawn("execFileSync", ["issue", "list"]),
  });
  return mergeBranchesInEitherOrder({ root, committed });
}

/** A throwaway tree, `files` keyed by path under it. */
function tree(files: Record<string, string>): string {
  const root = temporaryDirectory("gh-call-inventory-");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function mergeBranchesInEitherOrder({ root, committed }: MergeRepository): MergeOutcome {
  const regenerate = (): void => {
    if (!committed) {
      return;
    }

    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, INVENTORY_PATH), render(buildInventory(root)));
  };
  gitSucceeds(root, "init", "-q", "-b", "main");
  regenerate();
  gitSucceeds(root, "add", "-A");
  assert.ok(gitSucceeds(root, "commit", "-q", "-m", "base"), "the base commits");
  const branch = (name: string, file: string, arguments_: string[]): void => {
    assert.ok(gitSucceeds(root, "checkout", "-q", "-b", name, "main"));
    writeFileSync(join(root, file), spawn("spawnSync", arguments_));
    regenerate();
    gitSucceeds(root, "add", "-A");
    assert.ok(gitSucceeds(root, "commit", "-q", "-m", name), `${name} commits`);
  };
  branch("a", "src/a.ts", ["pr", "view"]);
  branch("b", "src/b.ts", ["run", "list"]);
  const isMergeClean = (first: string, second: string): boolean => {
    assert.ok(gitSucceeds(root, "checkout", "-q", "-B", `${first}-then-${second}`, "main"));
    const isClean = gitSucceeds(root, "merge", "--no-edit", first) && gitSucceeds(root, "merge", "--no-edit", second);
    if (!isClean) gitSucceeds(root, "merge", "--abort");
    return isClean;
  };
  return { aThenB: isMergeClean("a", "b"), bThenA: isMergeClean("b", "a") };
}

/**
 * Runs `git` in a throwaway repository, with an identity and no signing, and returns whether it exited 0. Background maintenance is off: git starts a DETACHED
 * `maintenance run --auto` after a commit, a process that can still be writing into the repository when the test removes it.
 * @param cwd the throwaway repository the command runs in
 * @param arguments_ the git arguments after the configuration flags
 */
function gitSucceeds(cwd: string, ...arguments_: string[]): boolean {
  try {
    execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "maintenance.auto=false", "-c", "gc.auto=0", ...arguments_], { cwd, stdio: "ignore", env: sandboxGitEnv() });
    return true;
  } catch {
    return false;
  }
}

test("two pull requests that each add a gh call merge in either order with no conflict (a11ign/a11ign#5126)", () => {
  assert.deepEqual(mergesInBothOrders({ committed: false }), { aThenB: true, bThenA: true });
});

test("negative control: the same two branches conflict when the inventory is a committed file, so the experiment above can fail", () => {
  const outcome = mergesInBothOrders({ committed: true });
  assert.equal(outcome.aThenB, false, "the committed file conflicts when merged a then b");
  assert.equal(outcome.bThenA, false, "and when merged b then a");
});
