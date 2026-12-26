// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, `git ls-remote`, the plugin's install step and the service manager are stand-ins
/**
 * What upkeep does with a web UI that downloads a prebuilt release instead of building its source (HEY-78).
 * @module
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLUGIN_INSTALL_ACTION, reinstallPlugin } from "../herdr-upkeep.ts";
import { afterRun, OLD_ROOT, REPO, world } from "./herdr-upkeep-fixture.ts";
import type { BrokenInstall } from "./herdr-upkeep-release.types.ts";

const releaseOnly = { ref: "v0.4.13", unbuilt: ["node_modules", "dist"], release: true, launcher: true };

test("HEY-78: a root with a release and no node_modules or dist is current: two runs in a row install nothing and restart nothing", () => {
  const first = world(releaseOnly);
  assert.deepEqual(first.run(), { said: [], failed: [], newFailures: 0 });
  const second = world({ ...releaseOnly, last: afterRun(first) });
  assert.deepEqual(second.run(), { said: [], failed: [], newFailures: 0 });
  for (const run of [first, second]) {
    assert.deepEqual(run.calls.filter((call) => /^(plugin|sh |terminal)/.test(call)), []);
    assert.deepEqual(run.statuses[0].plugins, [{ repo: REPO, newest: "v0.4.13" }]);
  }
});

test("HEY-78: a root with neither layout runs the plugin's install action once, in its root, with bun leading PATH, and no `herdr plugin install`", () => {
  const upkeep = world({ ref: "v0.4.13", unbuilt: ["node_modules", "dist"], launcher: true });
  const { said, failed } = upkeep.run();
  assert.deepEqual(upkeep.calls.filter((call) => /^(plugin|sh )/.test(call)), [`${PLUGIN_INSTALL_ACTION} in ${OLD_ROOT}`]);
  assert.equal(PLUGIN_INSTALL_ACTION, "sh scripts/with-bun.sh scripts/plugin-launch.ts install");
  assert.deepEqual(upkeep.envs, [{ PATH: "/h/.bun/bin:/usr/bin:/bin" }]);
  assert.deepEqual(said, [`rebuilt the herdr plugin ${REPO} at v0.4.13 with its install action`, "restarted the terminal service so it runs herdr web ui v0.4.13"]);
  assert.deepEqual(failed, []);
});

test("HEY-78: an install action that fails, or leaves no release, is one failure and is not run again at that tag", () => {
  for (const broken of [{ fail: [PLUGIN_INSTALL_ACTION] }, { buildFails: true }]) assertActionHeld(broken);
});

/** Asserts that the install action of a plugin that stays `broken` is run by one upkeep run and by no later one at the same tag. */
function assertActionHeld(broken: BrokenInstall): void {
  const start = { ref: "v0.4.13", unbuilt: ["node_modules", "dist"], launcher: true, ...broken };
  const first = world(start);
  const ran = first.run();
  assert.equal(ran.newFailures, 1);
  assert.match(ran.failed[0], /it said:/);
  assert.ok(ran.failed[0].includes(`\`${PLUGIN_INSTALL_ACTION}\` in ${OLD_ROOT}`), `the line says which folder to run it in: ${ran.failed[0]}`);
  assert.equal(first.statuses[0].plugins[0].failed?.command, PLUGIN_INSTALL_ACTION);
  const second = world({ ...start, last: afterRun(first) });
  assert.deepEqual(second.run(), { said: [], failed: [], newFailures: 0 });
  assert.deepEqual(second.calls.filter((call) => /^(plugin|sh |terminal)/.test(call)), []);
  assert.deepEqual(second.statuses[0].plugins, first.statuses[0].plugins, "the record stands");
}

test("HEY-78: doctor's reinstallPlugin runs the install action even when upkeep recorded it failing, and a plugin found built ends the record", () => {
  const first = world({ ref: "v0.4.13", unbuilt: ["node_modules", "dist"], launcher: true, fail: [PLUGIN_INSTALL_ACTION] });
  first.run();
  const asked = world({ ref: "v0.4.13", unbuilt: ["node_modules", "dist"], launcher: true, last: afterRun(first) });
  assert.equal(reinstallPlugin(asked.deps, REPO), `rebuilt the herdr plugin ${REPO} at v0.4.13 with its install action; restarted the terminal service so it runs herdr web ui v0.4.13`);
  const found = world({ ...releaseOnly, last: afterRun(first) });
  found.run();
  assert.deepEqual(found.statuses[0].plugins, [{ repo: REPO, newest: "v0.4.13" }]);
});
