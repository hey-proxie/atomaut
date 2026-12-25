// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git, tar and curl run in temporary folders against a server on 127.0.0.1; the services and the dependency install are stand-ins
/** An update from end to end with real git, `tar` and `curl`, in a temporary home: it moves, and it goes back. Every other test of it uses the stand-in in memory. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { didUpdate } from "../update.ts";
import { currentVersionName } from "../tool-copy/tool-install.ts";
import { updateFixture } from "./update-fixture.ts";
import { realWorld } from "./release-world-real.ts";

test("a real update moves to the newest release from its tag with its UI build, restarts what ran, and --version goes back", async () => {
  const world = realWorld();
  const rig = updateFixture({ states: { instance: "running" }, world });
  const server = await world.serve(join(rig.root, "releases"));
  rig.fetchUiFrom(server.url);
  rig.release("0.1.0");
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), true);
  rig.runFromVersion("v0.1.0");
  rig.release("0.2.0", "a fix", { shipsUiBuild: true });
  const distribution = join(rig.root, "dist");
  mkdirSync(distribution);
  writeFileSync(join(distribution, "index.html"), "<title>v0.2.0</title>\n");
  world.publish(server.root, "v0.2.0", distribution);
  rig.restarted.length = 0;
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), true);
  const version = join(rig.tool, "versions", "v0.2.0");
  assert.equal(currentVersionName(rig.tool), "v0.2.0");
  assert.equal(readFileSync(join(version, "src", "bin.ts"), "utf8"), "// atomaut 0.2.0\n");
  assert.equal(readFileSync(join(version, "ui-build", "index.html"), "utf8"), "<title>v0.2.0</title>\n");
  assert.deepEqual(rig.restarted, ["instance"]);
  assert.equal(didUpdate({ version: "v0.1.0", channel: "release" }, rig.deps()), true);
  assert.equal(currentVersionName(rig.tool), "v0.1.0");
});
