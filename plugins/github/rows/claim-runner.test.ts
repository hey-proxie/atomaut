// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `exec` is a recorder: no GitHub CLI runs
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakePluginDeps as fakePluginDependencies } from "../../../src/plugins/fakes/deps.ts";
import { createCodeHost } from "../code-host/code-host.ts";
import type { RunnerCall } from "./claim-runner.types.ts";

function codeHost(environment: Record<string, string>) {
  const calls: RunnerCall[] = [];
  const host = createCodeHost(fakePluginDependencies({ env: environment, exec: (_file, arguments_, options = {}) => { calls.push({ args: arguments_, options }); return { status: 0, stdout: "ok", stderr: "" }; } }));
  return { calls, rows: host.rows! };
}

test("a runner with a bound asks `gh` for that bound, and one made without git's variables takes the ones that are set off the call", () => {
  const { calls, rows } = codeHost({ HOME: "/home/x", GIT_DIR: "/elsewhere/.git", GIT_WORK_TREE: "/elsewhere" });
  assert.equal(rows.ownRunWithin(600_000, { withoutGitEnv: true })(["api", "repos/o/r/issues/1"]), "ok");
  assert.equal(calls[0].options.timeoutMs, 600_000, "the claim's bound, not the plugin's 30 s");
  assert.deepEqual(calls[0].options.withoutEnv, ["GIT_DIR", "GIT_WORK_TREE"], "and `GIT_*` is taken off, and nothing else");
});

test("CONTROL: a runner made without that option takes nothing off the environment, and the plugin's own runner keeps its 30 s", () => {
  const { calls, rows } = codeHost({ GIT_DIR: "/elsewhere/.git" });
  rows.ownRunWithin(120_000)(["api", "x"]);
  assert.equal("withoutEnv" in calls[0].options, false);
  assert.equal(calls[0].options.timeoutMs, 120_000);
  rows.ownRun(["api", "x"]);
  assert.equal(calls[1].options.timeoutMs, 30_000);
});
