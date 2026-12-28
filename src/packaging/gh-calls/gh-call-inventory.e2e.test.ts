/**
 * The two cases of the inventory that only the real git can answer: that no tracked file holds it, and that two branches which each add a call merge clean.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { sandboxGitEnv } from "@hey-proxie/toolchain/lib/git-env";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import type { GitFailure, MergeArrangement, MergeOutcome } from "./gh-call-inventory.types.ts";
import { buildInventory, INVENTORY_PATH, judgedRoot, render } from "./gh-call-inventory-program.ts";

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

/** The files of the base, and the file each of the two branches adds to it. */
const BASE_FILES = { "src/base.ts": spawn("execFileSync", ["issue", "list"]) };
const BRANCH_FILES = { a: { "src/a.ts": spawn("spawnSync", ["pr", "view"]) }, b: { "src/b.ts": spawn("spawnSync", ["run", "list"]) } };
const ARRANGEMENTS = ["committed", "ignored"] as const;

/** One repository holds both arrangements, each a base and two branches off it, written by one `git fast-import`. */
const repository = temporaryDirectoryForFile("gh-call-inventory-merge-");
git(["init", "-q"]);
git(["fast-import", "--quiet"], ARRANGEMENTS.map(historyOf).join(""));

/** The `fast-import` text of `arrangement`: where the inventory is committed, each commit holds it as generated from that commit's own files. */
function historyOf(arrangement: (typeof ARRANGEMENTS)[number]): string {
  const files = (added: Record<string, string>) => withInventory(arrangement, { ...BASE_FILES, ...added });
  const base = `refs/heads/${arrangement}/main`;
  return commitOf(base, files({})) + Object.entries(BRANCH_FILES).map(([name, added]) => commitOf(`refs/heads/${arrangement}/${name}`, files(added), base)).join("");
}

function withInventory(arrangement: (typeof ARRANGEMENTS)[number], sources: Record<string, string>): Record<string, string> {
  if (arrangement === "ignored") return { ".gitignore": `${INVENTORY_PATH}\n`, ...sources };
  return { ...sources, [INVENTORY_PATH]: render(buildInventory(tree(sources))) };
}

function commitOf(ref: string, files: Record<string, string>, parent?: string): string {
  const written = Object.entries(files).map(([path, text]) => `M 100644 inline ${path}\n${data(text)}`);
  const from = parent === undefined ? "" : `from ${parent}\n`;
  return `commit ${ref}\ncommitter test <test@example.com> 0 +0000\n${data(ref)}${from}${written.join("")}\n`;
}

function data(text: string): string {
  return `data ${Buffer.byteLength(text)}\n${text}\n`;
}

/**
 * Whether each order of merging the two branches into the base is clean. The first branch merged fast-forwards, so an order is one three-way merge of the second into the first.
 * @param given the arrangement to test
 * @param given.committed whether the inventory is a tracked file regenerated on each branch
 */
function mergesInBothOrders({ committed }: MergeArrangement): MergeOutcome {
  const prefix = committed ? "committed" : "ignored";
  return { aThenB: isMergeClean(`${prefix}/a`, `${prefix}/b`), bThenA: isMergeClean(`${prefix}/b`, `${prefix}/a`) };
}

/** Whether `git merge-tree` merges `second` into `first` clean: it ends 0 for that and 1 for a conflict, and anything else is no answer, so it throws. */
function isMergeClean(first: string, second: string): boolean {
  try {
    git(["merge-tree", "--write-tree", first, second]);
    return true;
  } catch (error) {
    if ((error as GitFailure).status === 1) return false;
    throw error;
  }
}

function git(commandArguments: string[], input = ""): void {
  execFileSync("git", commandArguments, { cwd: repository, input, stdio: ["pipe", "ignore", "pipe"], env: sandboxGitEnv() });
}

/** A throwaway tree, `files` keyed by path under it. */
function tree(files: Record<string, string>): string {
  const root = temporaryDirectoryForFile("gh-call-inventory-");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

test("two pull requests that each add a gh call merge in either order with no conflict (a11ign/a11ign#5126)", () => {
  assert.deepEqual(mergesInBothOrders({ committed: false }), { aThenB: true, bThenA: true });
});

test("negative control: the same two branches conflict when the inventory is a committed file, so the experiment above can fail", () => {
  const outcome = mergesInBothOrders({ committed: true });
  assert.equal(outcome.aThenB, false, "the committed file conflicts when merged a then b");
  assert.equal(outcome.bThenA, false, "and when merged b then a");
});
