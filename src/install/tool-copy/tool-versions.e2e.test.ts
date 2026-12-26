// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the releases are stood in for in memory, and node runs a probe in a temporary folder
/** What only a real node process shows of a version folder: it resolves the `current` link to the folder. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { didUpdate } from "../update.ts";
import { toolEntryOf, toolVersionAt, versionNameOf } from "./tool-versions.ts";
import { updateFixture } from "../update/update-fixture.ts";
import { runNodeScript } from "../update/release-world-real.ts";

/** An install at v0.1.0 in version folders, with the process running from it, and v0.2.0 cut since. */
function installedAtFirst() {
  const rig = updateFixture();
  rig.release("0.1.0");
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), true);
  rig.runFromVersion("v0.1.0");
  rig.release("0.2.0");
  return rig;
}

test("node started through current has TOOL_ROOT = the version folder, and a unit and the hook path name the folder, not the link", () => {
  const rig = installedAtFirst();
  didUpdate({ version: undefined, channel: "release" }, rig.deps());
  const real = readFileSync(fileURLToPath(new URL("../paths.ts", import.meta.url)), "utf8");
  const expression = "const modulePath = fileURLToPath(import.meta.url);\nexport const TOOL_ROOT = dirname(dirname(dirname(modulePath)));";
  assert.ok(real.includes(expression), "paths.ts still derives TOOL_ROOT from its own real path");
  const folder = join(rig.tool, "versions", "v0.2.0");
  mkdirSync(join(folder, "src", "install"), { recursive: true });
  writeFileSync(join(folder, "src", "install", "paths.ts"), `import { dirname } from "node:path";\nimport { fileURLToPath } from "node:url";\n${expression}\n`);
  writeFileSync(join(folder, "src", "probe.ts"), `import { TOOL_ROOT } from "./install/paths.ts";\nprocess.stdout.write(TOOL_ROOT);\n`);
  const ran = runNodeScript(join(rig.tool, "current", "src", "probe.ts"));
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(ran.stdout, realpathSync(folder));
  assert.equal(versionNameOf(ran.stdout), "v0.2.0");
  assert.equal(toolVersionAt(ran.stdout), "v0.2.0");
  assert.equal(toolEntryOf(ran.stdout), join(rig.tool, "current"), "a unit written by a process running from a version folder names the link");
  assert.equal(readlinkSync(join(rig.tool, "current")), join("versions", "v0.2.0"));
});
