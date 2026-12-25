/**
 * HEY-110: A TOOL RUN FROM A VERSION FOLDER READS ITS VERSION FROM THE FOLDER'S NAME.
 *
 * The units now run `<tool>/current`, a version folder that holds no git checkout, so `git tag --points-at HEAD` there fails and every tick would have printed `atomaut (version unreadable: ...)`
 * and skipped the messaging self-test. The module under test is copied into a real `<tool>/versions/<name>/src/lib` layout and run by a child `node` whose working directory is no git repository.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "./tmp-fixture.ts";
import { versionFolderOf } from "./tool-version.ts";

const MODULES = ["tool-version.ts", "git-env.ts", "release-tag.ts"];
const PROGRAM = 'import { liveToolVersion, toolVersionLine } from "./tool-version.ts"; console.log(JSON.stringify([liveToolVersion(), toolVersionLine()]));';

/** What `liveToolVersion()` and `toolVersionLine()` answer for the tool copied into a version folder named `folder`, `<root>/tool/versions/<folder>/src/lib`, run in a directory that is no git repository. */
function readFrom(folder: string): [string | null, string] {
  const root = tmpDir("tool-version-folder-");
  const library = join(root, "tool", "versions", folder, "src", "lib");
  mkdirSync(library, { recursive: true });
  for (const name of MODULES) copyFileSync(new URL(`./${name}`, import.meta.url), join(library, name));
  const run = execFileSync(process.execPath, ["--input-type=module", "-e", PROGRAM], { cwd: library, env: { ...process.env, GIT_CEILING_DIRECTORIES: root }, encoding: "utf8" });
  return JSON.parse(run) as [string | null, string];
}

test("HEY-110: from a release's version folder the version is the folder's name, and no git is asked", () => {
  assert.deepEqual(readFrom("v9.9.9"), ["v9.9.9", "atomaut v9.9.9"]);
});

test("HEY-110: from a main-channel version folder there is no release tag, and the line names the folder instead of failing", () => {
  assert.deepEqual(readFrom("main-1a2b3c4"), [null, "atomaut main-1a2b3c4"]);
});

test("HEY-110: a checkout is not a version folder", () => {
  assert.equal(versionFolderOf("/srv/acme/tools/agent-org/src/"), null);
  assert.equal(versionFolderOf("/home/a/.agent-org/tool/versions/v0.392.8/src/"), "v0.392.8");
});
