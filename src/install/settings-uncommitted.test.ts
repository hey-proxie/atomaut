// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- runs `git` in temporary repositories; nothing here reaches `gh` or `herdr`
/**
 * HEY-74: doctor says a settings folder's `project.json` changed and was not committed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { realGit, uncommittedSettingsChecks } from "./settings-uncommitted.ts";

const CHANGED = "settings changed and not committed: review with git diff";

const declarationIn = (root: string) => join(root, ".agent-org", "project.json");

/** A folder holding `.agent-org/project.json`: a repository that committed it, unless `commit` or `init` is turned off. */
function settingsFolder({ init = true, commit = true }: { init?: boolean; commit?: boolean } = {}): string {
  const root = tmpDir("settings-uncommitted-");
  mkdirSync(join(root, ".agent-org"));
  writeFileSync(declarationIn(root), "{\"schema\":1}\n");
  if (!init) return root;
  git(root, "init", "-q");
  if (commit) {
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "settings");
  }
  return root;
}

/** Run `git` with `args` in `root` as a fixture author, and fail the test when it fails. */
function git(root: string, ...args: string[]): void {
  const own = ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false"];
  const done = spawnSync("git", [...own, ...args], { cwd: root, env: sandboxGitEnv(), encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
}

/** The rows the real `git` gives for a host file naming `projects`. */
const rowsFor = (...projects: Array<Record<string, string>>) => uncommittedSettingsChecks(JSON.stringify({ projects }), realGit);

test("a changed project.json warns, with the diff and the restore that undo it", async () => {
  const root = settingsFolder();
  writeFileSync(declarationIn(root), "{\"schema\":1,\"code\":[]}\n");
  const [row, ...more] = await rowsFor({ id: "atomaut", checkout: "/nowhere", settings: root });
  assert.deepEqual(more, []);
  assert.deepEqual([row.name, row.ok, row.warning, row.detail], ["settings atomaut", true, true, CHANGED]);
  assert.ok(row.fix?.includes(`git -C ${root} diff HEAD -- .agent-org/project.json`));
  assert.ok(row.fix?.includes(`git -C ${root} checkout HEAD -- .agent-org/project.json`));
});

test("a change that is staged, and a deletion, warn too", async () => {
  const staged = settingsFolder();
  writeFileSync(declarationIn(staged), "{}\n");
  git(staged, "add", "-A");
  const deleted = settingsFolder();
  rmSync(declarationIn(deleted));
  const rows = await rowsFor({ id: "staged", settings: staged }, { id: "deleted", settings: deleted });
  assert.deepEqual(rows.map((row) => row.detail), [CHANGED, CHANGED]);
});

test("a committed project.json is an ok row", async () => {
  const rows = await rowsFor({ id: "a", settings: settingsFolder() });
  assert.deepEqual(rows, [{ name: "settings a", ok: true, detail: "project.json is committed", fix: null }]);
});

test("a project.json that was never committed, untracked or only staged, warns and says to commit it, with nothing to restore it from", async () => {
  const untracked = settingsFolder({ commit: false });
  const staged = settingsFolder({ commit: false });
  git(staged, "add", "-A");
  const rows = await rowsFor({ id: "untracked", settings: untracked }, { id: "staged", settings: staged });
  assert.deepEqual(rows.map((row) => [row.detail, row.fix?.includes(" add .agent-org/project.json"), row.fix?.includes("checkout HEAD")]), [[CHANGED, true, false], [CHANGED, true, false]]);
});

test("a hook's GIT_DIR does not point the reading at another repository", async () => {
  const settings = settingsFolder();
  const other = settingsFolder();
  writeFileSync(declarationIn(other), "{}\n");
  git(other, "commit", "-q", "-a", "-m", "another project\x27s settings");
  const [row] = await withGitDir(join(other, ".git"), () => rowsFor({ id: "a", settings }));
  assert.equal(row.detail, "project.json is committed");
});

/** What `body` answers with `GIT_DIR` set to `dir`, which is put back as it was. */
async function withGitDir<T>(dir: string, body: () => Promise<T>): Promise<T> {
  const before = process.env.GIT_DIR;
  try {
    process.env.GIT_DIR = dir;
    return await body();
  } finally {
    restoreGitDir(before);
  }
}

/** Put `GIT_DIR` back to `value`, which is undefined when it was not set. */
function restoreGitDir(value: string | undefined): void {
  if (value === undefined) delete process.env.GIT_DIR;
  else process.env.GIT_DIR = value;
}

test("a folder that is no repository, one that keeps project.json ignored, and one that is not there give no row", async () => {
  const ignored = settingsFolder({ commit: false });
  writeFileSync(join(ignored, ".gitignore"), ".agent-org/\n");
  assert.deepEqual(await rowsFor({ id: "plain", settings: settingsFolder({ init: false }) }, { id: "ignored", settings: ignored }, { id: "gone", settings: "/nowhere/at/all" }), []);
});

test("a project with no `settings` is read from its checkout", async () => {
  const root = settingsFolder();
  writeFileSync(declarationIn(root), "{}\n");
  const [row] = await rowsFor({ id: "a", checkout: root });
  assert.deepEqual([row.name, row.detail], ["settings a", CHANGED]);
});

test("a git that cannot read the status is said, never reported as committed", async () => {
  const rows = await uncommittedSettingsChecks(JSON.stringify({ projects: [{ id: "a", settings: "/s" }] }),
    async (_root, args) => (args.includes("rev-parse") ? { status: 0, stdout: "true\n" } : { status: 128, stdout: "" }));
  assert.deepEqual(rows.map((row) => [row.detail, row.warning]), [["git could not say whether project.json is committed", true]]);
});

test("a project with no id, which no row could be named for, gives none", async () => {
  const root = settingsFolder();
  assert.deepEqual(await rowsFor({ settings: root }), []);
});

test("a host file that does not read or does not parse gives no row", async () => {
  assert.deepEqual(await uncommittedSettingsChecks(null, realGit), []);
  assert.deepEqual(await uncommittedSettingsChecks("not json", realGit), []);
});
