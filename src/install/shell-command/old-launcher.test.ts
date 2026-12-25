// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads the no-token declaration only from a line comment
// no-token: none -- launchers in a temporary bin directory; no token, key or GitHub call is made
/** HEY-280: the `agent-org` launcher goes when it is the tool's own and nothing needs it, and stays otherwise. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { launcherText } from "./launcher.ts";
import { removeOldLauncher } from "./old-launcher.ts";

/** A bin directory with `atomaut` and an `agent-org` that runs the tool, and a version folder that shipped the old command. */
function binWithOldLauncher() {
  const home = temporaryDirectory("old-launcher-");
  const binDirectory = join(home, "bin");
  const toolHome = join(home, ".agent-org");
  const shippedIt = join(toolHome, "tool", "versions", "v0.423.0");
  mkdirSync(binDirectory);
  mkdirSync(join(shippedIt, "host"), { recursive: true });
  writeFileSync(join(shippedIt, "host", "agent-org"), "");
  const [path, replacement] = [join(binDirectory, "agent-org"), join(binDirectory, "atomaut")];
  writeFileSync(path, launcherText({ agentOrgHome: toolHome, current: join(toolHome, "tool", "current") }));
  writeFileSync(replacement, "");
  const remove = (inUse: readonly string[] | null = []) => removeOldLauncher({ binDir: binDirectory, toolHomes: [toolHome], toolRootsInUse: () => inUse }, assert.fail);
  return { home, path, replacement, shippedIt, remove };
}

test("HEY-280: the tool's own old launcher is removed, and a second call finds nothing", () => {
  const bin = binWithOldLauncher();
  assert.deepEqual(bin.remove([join(bin.home, "a-later-version")]), [`removed ${bin.path}, which atomaut replaces`]);
  assert.equal(existsSync(bin.path), false);
  assert.deepEqual(bin.remove(), []);
});

test("HEY-280: it stays for a run pinned to a release that shipped it, and when the queue cannot be read", () => {
  const bin = binWithOldLauncher();
  assert.deepEqual([bin.remove([bin.shippedIt]), bin.remove(null)], [[], []]);
  assert.equal(existsSync(bin.path), true);
});

test("HEY-280: it stays when no atomaut stands beside it", () => {
  const bin = binWithOldLauncher();
  rmSync(bin.replacement);
  assert.deepEqual(bin.remove(), []);
  assert.equal(existsSync(bin.path), true);
});

test("HEY-280: another program of that name is left alone, and so is a link", () => {
  const bin = binWithOldLauncher();
  const own = join(bin.home, "own");
  writeFileSync(own, launcherText({ agentOrgHome: join(bin.home, ".agent-org"), current: join(bin.home, ".agent-org", "tool", "current") }));
  writeFileSync(bin.path, "#!/bin/sh\nexec node '/opt/another/src/bin.ts' \"$@\"\n");
  assert.deepEqual(bin.remove(), []);
  rmSync(bin.path);
  symlinkSync(own, bin.path);
  assert.deepEqual(bin.remove(), []);
  assert.equal(existsSync(bin.path), true);
});
