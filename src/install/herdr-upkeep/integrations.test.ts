/** A11-184: herdr's integrations, as herdr says them and as upkeep re-installs them. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { statusText, world } from "./herdr-upkeep-fixture.ts";
import { integrationStates } from "./integrations.ts";

const states = (text: string) => integrationStates(text).map(({ name, state, detail }) => [name, state, detail]);

test("A11-184: the integration status is read per agent: current, outdated (v8 < v10), not installed, no line, and a line that is not a state", () => {
  assert.deepEqual(states(statusText("current (v10)", "current (v8)")), [["claude", "current", "current (v10)"], ["codex", "current", "current (v8)"], ["opencode", "current", "current (v13)"]]);
  assert.deepEqual(states("claude: outdated (v8 < v10)\ncodex: current (v8) (/h/.codex/x.sh)\n"), [["claude", "outdated", "outdated (v8 < v10)"], ["codex", "current", "current (v8)"], ["opencode", "missing", "not listed by herdr"]]);
  assert.deepEqual(states("claude: not installed (/h/.claude/hooks/x.sh)\n"), [["claude", "missing", "not installed"], ["codex", "missing", "not listed by herdr"], ["opencode", "missing", "not listed by herdr"]]);
  assert.deepEqual(states("claude: currently broken\ncodex: ???\n"), [["claude", "missing", "currently broken"], ["codex", "missing", "???"], ["opencode", "missing", "not listed by herdr"]], "unknown is never read as current: an install is idempotent");
  assert.deepEqual(states("pi: current (v3)\n").map(([, state]) => state), ["missing", "missing", "missing"], "only the three atomaut agents are read");
});

test("A11-184: auto-update re-installs an outdated claude integration, says what changed, and does not touch a current codex or opencode integration", () => {
  const upkeep = world({ claude: "outdated (v8 < v10)" });
  const { said, failed } = upkeep.run();
  assert.deepEqual(said, ["reinstalled herdr's claude integration (it was outdated (v8 < v10); now current (v10))"]);
  assert.deepEqual(failed, []);
  assert.ok(upkeep.calls.includes("integration install claude"));
  assert.ok(!upkeep.calls.includes("integration install codex"), "a current integration is left alone");
  assert.ok(!upkeep.calls.includes("integration install opencode"), "a current integration is left alone");
});

test("A11-184: auto-update installs a missing codex integration and an outdated opencode one, and with all three current runs no install and says nothing", () => {
  const missing = world({ codex: "not installed" });
  assert.deepEqual(missing.run().said, ["reinstalled herdr's codex integration (it was not installed; now current (v8))"]);
  const outdatedOpencode = world({ opencode: "outdated (v12 < v13)" });
  assert.deepEqual(outdatedOpencode.run().said, ["reinstalled herdr's opencode integration (it was outdated (v12 < v13); now current (v13))"]);
  assert.ok(outdatedOpencode.calls.includes("integration install opencode"));
  const quiet = world();
  assert.deepEqual(quiet.run(), { said: [], failed: [], newFailures: 0 }, "a quiet ten-minute run adds no line to the log");
  assert.deepEqual(quiet.calls.filter((call) => call.includes("install")), []);
  assert.deepEqual(quiet.restarts, []);
});

test("A11-184: a herdr build that prints NO opencode line is left alone by the upkeep -- the install cannot teach a herdr that does not know the name, and doctor owns the warning (PR review, 2026-12-06)", () => {
  const preOpenCode = world({ unlisted: ["opencode"] });
  const { said, failed } = preOpenCode.run();
  assert.deepEqual(said, [], "nothing is reinstalled and nothing is said: the quiet ten-minute run stays quiet on a herdr that predates OpenCode");
  assert.deepEqual(failed, [], "unlisted is not a failure the upkeep retries: a failed reinstall every ten minutes is the noise `unknownToHerdr` exists to avoid");
  assert.ok(preOpenCode.calls.every((call) => !call.includes("integration install")), `no install is attempted: ${preOpenCode.calls.join(", ")}`);
  const listed = world({ opencode: "outdated (v12 < v13)" });
  listed.run();
  assert.ok(listed.calls.includes("integration install opencode"));
});

test("A11-184: an integration that fails to install, or installs and is still not current, is a failure naming the command; a status that cannot be read stops the integrations only", () => {
  const refused = world({ claude: "outdated (v8 < v10)", fail: ["integration install claude"] });
  assert.deepEqual(refused.run().failed, ["herdr's claude integration is outdated (v8 < v10), and `herdr integration install claude` failed: herdr: integration install claude refused"]);
  const stuck = world({ claude: "outdated (v8 < v10)", unchanged: true });
  assert.deepEqual(stuck.run().failed, ["`herdr integration install claude` ran, but herdr's claude integration is still outdated (v8 < v10)"]);
  const unreadable = world({ fail: ["integration status"] });
  const { failed } = unreadable.run();
  assert.match(failed[0], /^could not read `herdr integration status` \(herdr: integration status refused\), so herdr's integrations were not checked$/);
  assert.equal(unreadable.statuses.length, 1, "the plugins and the status file are still done");
});
