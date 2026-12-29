/**
 * HEY-593: the real `pr:open edit`, without `--repo`, in a checkout of a second repository and in a directory that is no checkout. A stand-in `gh`,
 * first on `PATH`, logs what it is asked and answers pull request 7 of the second repository with the tree's head, and any other's with another branch.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { fixtureGit } from "../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { REPO } from "../project/project-identity.ts";

const BIN = fileURLToPath(new URL("../bin.ts", import.meta.url));
const SECOND = "example/second";
const BRANCH = "admin/second-593";
const BODY = "Closes: none -- a follow-up";

/** A linked worktree, where `pr:open` may be launched, of a checkout whose `origin` is the second repository. */
const copy = copiedRepository("pr-open-edit-repository-", (root) => {
  const primary = join(root, "primary");
  const tree = join(root, "tree");
  fixtureGit(root, "init", "-q", "-b", "main", primary);
  fixtureGit(primary, "commit", "-q", "--allow-empty", "-m", "base");
  fixtureGit(primary, "remote", "add", "origin", `https://github.com/${SECOND}.git`);
  fixtureGit(primary, "worktree", "add", "-q", "-b", BRANCH, tree);
  return { root, trees: [tree] };
});

/** A folder whose `gh` answers for the pull requests of `head`, and the log of the arguments of each call. */
function standInGh(head: string) {
  const folder = temporaryDirectory("pr-open-edit-repository-gh-");
  const log = join(folder, "calls.log");
  const script = [
    `#!${process.execPath}`,
    "const asked = process.argv.slice(2).join(' ');",
    `require('node:fs').appendFileSync(${JSON.stringify(log)}, asked + String.fromCharCode(10));`,
    `const own = asked.includes(${JSON.stringify(SECOND)});`,
    `const ref = own ? ${JSON.stringify(BRANCH)} : 'admin/another';`,
    `if (asked.includes('/pulls/7 ')) process.stdout.write(JSON.stringify({ ref, oid: ${JSON.stringify(head)} }));`,
    "else process.stdout.write(asked.startsWith('pr view ') ? JSON.stringify({ state: 'MERGED' }) : '[]');",
  ].join("\n");
  writeFileSync(join(folder, "gh"), script, { mode: 0o755 });
  writeFileSync(log, "");
  return { folder, calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean) };
}

/** `pr:open edit 7` run in `cwd` as a row's (no `ATOMAUT_TICKET`), with `gh` from `folder`. */
function editFrom(cwd: string, folder: string) {
  const environment = { ...process.env, PATH: `${folder}${delimiter}${process.env.PATH ?? ""}`, ATOMAUT_TICKET: "" };
  return spawnSync(process.execPath, [BIN, "pr:open", "edit", "7", "--body", BODY], { cwd, encoding: "utf8", env: environment });
}

test("HEY-593: `pr:open edit` with no `--repo` in a second repository's checkout edits that repository's pull request", () => {
  const [tree] = copy().trees;
  const gh = standInGh(fixtureGit(tree, "rev-parse", "HEAD").trim());
  const run = editFrom(tree, gh.folder);
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  const calls = gh.calls();
  const edits = calls.filter((call) => call.startsWith("pr edit "));
  assert.equal(edits.length, 1, calls.join("\n"));
  assert.ok(edits[0].startsWith("pr edit 7 ") && edits[0].endsWith(`--repo ${SECOND}`), edits[0]);
  assert.deepEqual(calls.filter((call) => call.includes(`repos/${REPO}/pulls/7`)), []);
});

test("HEY-593: `pr:open edit` with no `--repo` outside a checkout is refused, saying what to do, and `gh` is not asked", () => {
  const folder = temporaryDirectory("pr-open-edit-repository-none-");
  mkdirSync(join(folder, "work"));
  const gh = standInGh("0");
  const run = editFrom(join(folder, "work"), gh.folder);
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /no `--repo` was given, and this directory's `origin` names no GitHub repository \(or it is no checkout\)/);
  assert.deepEqual(gh.calls(), []);
});
