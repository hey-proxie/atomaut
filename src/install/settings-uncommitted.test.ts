// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `git` is the stand-in (`settings-git.e2e.test.ts` holds it to git); no program starts
/**
 * HEY-74: doctor says a settings folder's `project.json` changed and was not committed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { memorySettingsGit } from "./settings-git-memory.test.support.ts";
import type { SettingsState } from "./settings-git-memory.test.support.types.ts";
import { uncommittedSettingsChecks } from "./settings-uncommitted.ts";

const CHANGED = "settings changed and not committed: review with git diff";

/** The state of each settings folder a test made. */
const folders: Record<string, SettingsState> = {};
const git = memorySettingsGit(folders);
const made = { count: 0 };

/** A settings folder git sees in `state`. */
function settingsFolder(state: SettingsState = "committed"): string {
  made.count += 1;
  const root = `/settings/${made.count}`;
  folders[root] = state;
  return root;
}

/** The rows the stand-in gives for a host file naming `projects`. */
const rowsFor = (...projects: Array<Record<string, string>>) => uncommittedSettingsChecks(JSON.stringify({ projects }), git);

test("a changed project.json warns, with the diff and the restore that undo it", async () => {
  const root = settingsFolder("changed");
  const [row, ...more] = await rowsFor({ id: "atomaut", checkout: "/nowhere", settings: root });
  assert.deepEqual(more, []);
  assert.deepEqual([row.name, row.ok, row.warning, row.detail], ["settings atomaut", true, true, CHANGED]);
  assert.ok(row.fix?.includes(`git -C ${root} diff HEAD -- .agent-org/project.json`));
  assert.ok(row.fix?.includes(`git -C ${root} checkout HEAD -- .agent-org/project.json`));
});

test("a change that is staged, and a deletion, warn too", async () => {
  const staged = settingsFolder("staged");
  const deleted = settingsFolder("deleted");
  const rows = await rowsFor({ id: "staged", settings: staged }, { id: "deleted", settings: deleted });
  assert.deepEqual(rows.map((row) => row.detail), [CHANGED, CHANGED]);
});

test("a committed project.json is an ok row", async () => {
  const rows = await rowsFor({ id: "a", settings: settingsFolder() });
  assert.deepEqual(rows, [{ name: "settings a", ok: true, detail: "project.json is committed", fix: null }]);
});

test("a project.json that was never committed, untracked or only staged, warns and says to commit it, with nothing to restore it from", async () => {
  const untracked = settingsFolder("untracked");
  const staged = settingsFolder("added");
  const rows = await rowsFor({ id: "untracked", settings: untracked }, { id: "staged", settings: staged });
  assert.deepEqual(rows.map((row) => [row.detail, row.fix?.includes(" add .agent-org/project.json"), row.fix?.includes("checkout HEAD")]), [[CHANGED, true, false], [CHANGED, true, false]]);
});

test("a folder that is no repository, one that keeps project.json ignored, and one that is not there give no row", async () => {
  assert.deepEqual(await rowsFor({ id: "plain", settings: settingsFolder("plain") }, { id: "ignored", settings: settingsFolder("ignored") }, { id: "gone", settings: "/nowhere/at/all" }), []);
});

test("a project with no `settings` is read from its checkout", async () => {
  const root = settingsFolder("changed");
  const [row] = await rowsFor({ id: "a", checkout: root });
  assert.deepEqual([row.name, row.detail], ["settings a", CHANGED]);
});

test("a git that cannot read the status is said, never reported as committed", async () => {
  const rows = await uncommittedSettingsChecks(JSON.stringify({ projects: [{ id: "a", settings: "/s" }] }),
    async (_root, arguments_) => (arguments_.includes("rev-parse") ? { status: 0, stdout: "true\n" } : { status: 128, stdout: "" }));
  assert.deepEqual(rows.map((row) => [row.detail, row.warning]), [["git could not say whether project.json is committed", true]]);
});

test("a project with no id, which no row could be named for, gives none", async () => {
  const root = settingsFolder();
  assert.deepEqual(await rowsFor({ settings: root }), []);
});

test("a host file that does not read or does not parse gives no row", async () => {
  assert.deepEqual(await uncommittedSettingsChecks(null, git), []);
  assert.deepEqual(await uncommittedSettingsChecks("not json", git), []);
});

test("a settings folder inside a `.git`, where git answers and says it is no work tree, gives no row", async () => {
  assert.deepEqual(await rowsFor({ id: "a", settings: settingsFolder("gitdir") }), []);
});
