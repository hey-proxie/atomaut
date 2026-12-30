import assert from "node:assert/strict";
import { mkdirSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { installed } from "../../update/installed-rig-fixture.ts";
import { addEmptyBin, versionFolder } from "../../update/version-folder.test.support.ts";
import { currentVersionName, swapCurrent } from "./current-version.ts";

test("current is never pointed at a version that is not built", () => {
  const rig = installed();
  assert.throws(() => swapCurrent(rig.tool, "v9.9.9"), /^Error: versions\/v9\.9\.9 is not built, so current stays where it is$/);
  assert.equal(currentVersionName(rig.tool), "v0.1.0");
});

test("A11-266: current does not move to a release that declares a UI build and has none", () => {
  const root = temporaryDirectory("ui-asset-");
  const tool = join(root, "tool");
  for (const [name, ships] of [["v0.4.0", false], ["v0.5.0", true]] as const) {
    const folder = versionFolder(tool, name, { shipsUiBuild: ships });
    addEmptyBin(folder);
  }
  symlinkSync(join("versions", "v0.4.0"), join(tool, "current"), "dir");
  assert.throws(() => swapCurrent(tool, "v0.5.0"), /^Error: versions\/v0\.5\.0 declares a UI build and has none, so current stays where it is$/);
  assert.equal(readlinkSync(join(tool, "current")), join("versions", "v0.4.0"), "the link is where it was");
  mkdirSync(join(tool, "versions", "v0.5.0", "ui-build"));
  writeFileSync(join(tool, "versions", "v0.5.0", "ui-build", "index.html"), "built\n");
  swapCurrent(tool, "v0.5.0");
  assert.equal(readlinkSync(join(tool, "current")), join("versions", "v0.5.0"));
});

test("A11-266: the main channel's folder, which has no Release to fetch from, may become current without a build", () => {
  const root = temporaryDirectory("ui-asset-");
  const tool = join(root, "tool");
  const folder = versionFolder(tool, "main-1a2b3c4d", { shipsUiBuild: true });
  mkdirSync(join(folder, "src"), { recursive: true });
  writeFileSync(join(folder, "src", "bin.ts"), "");
  swapCurrent(tool, "main-1a2b3c4d");
  assert.equal(readlinkSync(join(tool, "current")), join("versions", "main-1a2b3c4d"));
});
