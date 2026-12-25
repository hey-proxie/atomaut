/**
 * HEY-110: A TOOL RUN FROM A VERSION FOLDER READS ITS VERSION FROM THE FOLDER'S NAME.
 *
 * The units now run `<tool>/current`, a version folder that holds no git checkout, so `git tag --points-at HEAD` there fails and every tick would have printed `atomaut (version unreadable: ...)`
 * and skipped the messaging self-test. The module under test is copied into a real `<tool>/versions/<name>/src/lib` layout and run by a child `node` whose working directory is no git repository.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { versionFolderOf } from "./tool-version.ts";

test("HEY-110: a checkout is not a version folder", () => {
  assert.equal(versionFolderOf("/srv/acme/tools/agent-org/src/"), null);
  assert.equal(versionFolderOf("/home/a/.agent-org/tool/versions/v0.392.8/src/"), "v0.392.8");
});
