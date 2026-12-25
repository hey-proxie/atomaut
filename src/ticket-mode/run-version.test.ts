// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, git, the tracker and the clock are all injected; the only process spawned is `node`, to read the path a script runs from
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { poolFixture } from "./pool/pool-fixture.ts";
import { pluginCopiesOf } from "./pool-prepare/pool-pin.ts";
import { reasonOf, updateLines } from "./board-view/run-reason.ts";

test("A11-169: a start records the conventions plugin's install path and commit, and none when the record cannot be read", async () => {
  const dir = tmpDir("ticket-plugin-");
  const install = join(dir, "cache", "a11ign", "0.1.0");
  mkdirSync(install, { recursive: true });
  const record = join(dir, "installed_plugins.json");
  writeFileSync(record, JSON.stringify({ version: 2, plugins: { "a11ign@m": [{ scope: "user", installPath: install, gitCommitSha: "abc123" }] } }));
  assert.deepEqual(pluginCopiesOf(["a11ign@m"], "/work/t", record), [{ plugin: "a11ign@m", path: install, commit: "abc123" }]);
  assert.deepEqual(pluginCopiesOf(["a11ign@m"], "/work/t", join(dir, "missing.json")), []);
  const made = poolFixture({ tickets: { plugins: ["a11ign@m"] }, pluginRecord: record });
  await made.pool.tick();
  assert.deepEqual(made.entry("NBF-1").pluginCopy, [{ plugin: "a11ign@m", path: install, commit: "abc123" }]);
});

test("A11-169: a run shows its version only when it is not the instance's", () => {
  const run = { ticket: { key: "NBF-1" }, phase: "running", workspace: "w1", toolVersion: "v0.273.0" };
  assert.deepEqual(updateLines(run, { note: null, instanceVersion: "v0.280.0" }), ["on v0.273 (instance v0.280)"]);
  assert.deepEqual(updateLines(run, { note: null, instanceVersion: "v0.273.0" }), [], "a run on the instance's version says nothing extra");
  assert.deepEqual(updateLines(run, undefined), []);
  assert.deepEqual(updateLines({ ...run, toolVersion: "v0.273.1" }, { note: null, instanceVersion: "v0.273.2" }), ["on v0.273.1 (instance v0.273.2)"], "versions that differ only by patch are told apart");
  assert.deepEqual(updateLines({ ...run, phase: "finished", workspace: undefined }, { note: null, instanceVersion: "v0.280.0" }), [], "a finished run holds no copy");
  assert.deepEqual(reasonOf(run), { line: null, question: null });
});
