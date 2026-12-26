// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- runs `git` in temporary repositories; nothing here reaches `gh` or `herdr`
/**
 * THE CONTRACT of the settings row's stand-in git: its three reads, run against real git and against `memorySettingsGit`; and that real git reads no hook's `GIT_DIR`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { fixtureGit } from "../lib/git/git-fixture.ts";
import { memorySettingsGit } from "./settings-git-memory.test.support.ts";
import type { GitDirectoryBody } from "./settings-git.e2e.test.types.ts";
import type { SettingsState } from "./settings-git-memory.test.support.types.ts";
import { realGit, uncommittedSettingsChecks } from "./settings-uncommitted.ts";
import type { GitRead } from "./settings-uncommitted.types.ts";

const DECLARATION = ".agent-org/project.json";
const declarationIn = (root: string) => join(root, DECLARATION);
const STATES: readonly SettingsState[] = ["committed", "changed", "staged", "deleted", "untracked", "added", "ignored", "gitdir", "plain"];

/** One folder in each state, the committed ones copied from one repository's shape. */
const folders = copiedRepository("settings-git-", (root) => {
  const committed = join(root, "committed");
  declare(committed);
  fixtureGit(committed, "init", "-q");
  fixtureGit(committed, "add", "-A");
  fixtureGit(committed, "commit", "-q", "-m", "settings");
  const unborn = join(root, "unborn");
  declare(unborn);
  fixtureGit(unborn, "init", "-q");
  declare(join(root, "plain"));
  return { committed, unborn, plain: join(root, "plain") };
});

function declare(root: string): void {
  mkdirSync(join(root, ".agent-org"), { recursive: true });
  writeFileSync(declarationIn(root), "{\"schema\":1}\n");
}

/** A folder git sees in `state`. */
function folderIn(state: SettingsState): string {
  const { committed, unborn, plain } = folders();
  if (state === "plain") return plain;
  if (state === "gitdir") return join(committed, ".git");
  if (state === "untracked") return unborn;
  if (state === "added") return added(unborn);
  if (state === "ignored") return ignored(unborn);
  return altered(committed, state);
}

function added(root: string): string {
  fixtureGit(root, "add", "-A");
  return root;
}

function ignored(root: string): string {
  writeFileSync(join(root, ".gitignore"), ".agent-org/\n");
  return root;
}

function altered(root: string, state: SettingsState): string {
  if (state === "deleted") rmSync(declarationIn(root));
  else if (state !== "committed") writeFileSync(declarationIn(root), "{}\n");
  if (state === "staged") fixtureGit(root, "add", "-A");
  return root;
}

/** What `uncommittedSettingsChecks` reads through `git` of the folder `root`, as far as it reads it. */
async function reads(git: GitRead, root: string) {
  const inside = await git(root, ["rev-parse", "--is-inside-work-tree"]);
  if (inside.stdout.trim() !== "true") return { inside: false };
  const status = await git(root, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=all", "--", DECLARATION]);
  const tracked = await git(root, ["ls-files", "--error-unmatch", "--", DECLARATION]);
  return { inside: true, status: status.status, seen: status.stdout.slice(0, 2), tracked: tracked.status === 0 };
}

for (const state of STATES) {
  test(`git and the stand-in read the same of a ${state} declaration`, async () => {
    assert.deepEqual(await reads(memorySettingsGit({ "/s": state }), "/s"), await reads(realGit, folderIn(state)));
  });
}

test("a hook's GIT_DIR does not point the reading at another repository", async () => {
  const settings = folders().committed;
  const other = folders().committed;
  writeFileSync(declarationIn(other), "{}\n");
  fixtureGit(other, "commit", "-q", "-a", "-m", "another project's settings");
  const [row] = await withGitDirectory(join(other, ".git"), () => uncommittedSettingsChecks(JSON.stringify({ projects: [{ id: "a", settings }] }), realGit));
  assert.equal(row.detail, "project.json is committed");
});

/**
 * What `body` answers with `GIT_DIR` set to `dir`, which is put back as it was.
 * @param directory the folder that GIT_DIR is set to
 */
async function withGitDirectory<T>(directory: string, body: GitDirectoryBody<T>): Promise<T> {
  const before = process.env.GIT_DIR;
  try {
    process.env.GIT_DIR = directory;
    return await body();
  } finally {
    restoreGitDirectory(before);
  }
}

/** Put `GIT_DIR` back to `value`, which is undefined when it was not set. */
function restoreGitDirectory(value: string | undefined): void {
  if (value === undefined) delete process.env.GIT_DIR;
  else process.env.GIT_DIR = value;
}
