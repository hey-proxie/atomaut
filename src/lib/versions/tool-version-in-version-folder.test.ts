/**
 * HEY-110: A TOOL RUN FROM A VERSION FOLDER READS ITS VERSION FROM THE FOLDER'S NAME.
 *
 * The units now run `<tool>/current`, a version folder that holds no git checkout, so `git tag --points-at HEAD` there fails and every tick would have printed `atomaut (version unreadable: ...)`
 * and skipped the messaging self-test. The module under test is copied into a real `<tool>/versions/<name>/src/lib` layout and run by a child `node` whose working directory is no git repository.
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { temporaryDirectory } from "../temporary-fixture.ts";
import type * as toolVersionModule from "./tool-version.ts";
import { versionFolderOf } from "./tool-version.ts";

test("HEY-110: a checkout is not a version folder", () => {
  assert.equal(versionFolderOf("/srv/acme/tools/agent-org/src/"), null);
  assert.equal(versionFolderOf("/home/a/.agent-org/tool/versions/v0.392.8/src/"), "v0.392.8");
});


const MODULES = ["versions/tool-version.ts", "git-environment.ts", "versions/release-tag.ts"];

/** What `liveToolVersion()` and `toolVersionLine()` answer for the tool copied into a version folder named `folder`, `<root>/tool/versions/<folder>/src/lib`, which is no git repository. */
async function readFrom(folder: string): Promise<[string | null, string]> {
  const root = temporaryDirectory("tool-version-folder-");
  const library = join(root, "tool", "versions", folder, "src", "lib");
  mkdirSync(join(library, "versions"), { recursive: true });
  for (const name of MODULES) copyFileSync(new URL(`../${name}`, import.meta.url), join(library, name));
  const copied = (await import(pathToFileURL(join(library, "versions", "tool-version.ts")).href)) as typeof toolVersionModule;
  return [copied.liveToolVersion(), copied.toolVersionLine()];
}

test("HEY-110: from a release's version folder the version is the folder's name, and no git is asked", async () => {
  assert.deepEqual(await readFrom("v9.9.9"), ["v9.9.9", "atomaut v9.9.9"]);
});

test("HEY-110: from a main-channel version folder there is no release tag, and the line names the folder instead of failing", async () => {
  assert.deepEqual(await readFrom("main-1a2b3c4"), [null, "atomaut main-1a2b3c4"]);
});
