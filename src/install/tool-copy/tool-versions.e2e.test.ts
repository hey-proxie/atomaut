/** What only a real node process shows of a version folder: it resolves the `current` link to the folder. */
import assert from "node:assert/strict";
import { cpSync, readlinkSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { TOOL_ROOT } from "../paths.ts";
import { didUpdate } from "../update.ts";
import { runNodeScript } from "../update/release-world-real.ts";
import { updateFixture } from "../update/update-fixture.ts";
import { toolEntryOf, toolVersionAt, versionNameOf } from "./tool-versions.ts";

/** An install at v0.1.0 in version folders, with the process running from it, and v0.2.0 cut since. */
function installedAtFirst() {
  const rig = updateFixture();
  rig.release("0.1.0");
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), true);
  rig.runFromVersion("v0.1.0");
  rig.release("0.2.0");
  return rig;
}

/**
 * Whether a path under `src` is a folder or a module of the program, so the version folder holds the real `paths.ts` and all it imports.
 * @param path the path about to be copied
 */
const isProgramPath = (path: string): boolean => (path.endsWith(".ts") ? !path.includes(".test.") : statSync(path).isDirectory());

test("node started through current has TOOL_ROOT = the version folder, and a unit and the hook path name the folder, not the link", () => {
  const rig = installedAtFirst();
  didUpdate({ version: undefined, channel: "release" }, rig.deps());
  const folder = join(rig.tool, "versions", "v0.2.0");
  cpSync(join(TOOL_ROOT, "src"), join(folder, "src"), { recursive: true, filter: isProgramPath });
  writeFileSync(join(folder, "src", "probe.ts"), `import { TOOL_ROOT } from "./install/paths.ts";\nprocess.stdout.write(TOOL_ROOT);\n`);
  const ran = runNodeScript(join(rig.tool, "current", "src", "probe.ts"));
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(ran.stdout, realpathSync(folder));
  assert.equal(versionNameOf(ran.stdout), "v0.2.0");
  assert.equal(toolVersionAt(ran.stdout), "v0.2.0");
  assert.equal(toolEntryOf(ran.stdout), join(rig.tool, "current"), "a unit written by a process running from a version folder names the link");
  assert.equal(readlinkSync(join(rig.tool, "current")), join("versions", "v0.2.0"));
});
