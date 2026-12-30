/** A worker's settings and command-line flags: its permissions, hooks, plugins and host file, and the git and gh commands a planning run is refused. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { clones } from "./brief-fixture.ts";
import type { StatusLineSettings } from "./settings-and-flags.types.ts";
import { firstPrompt, workerFlags, workerSettings } from "./worker-files.ts";

test("a machine's plugins are enabled in the worker's own settings, and none are named when it has none", () => {
  const base = { model: "sonnet", ticketDir: "/d", readDirs: [], hook: { node: "/n", bin: "/b" } };
  assert.deepEqual(workerSettings({ ...base, plugins: ["nbl-ui@applied-ai"] }).enabledPlugins, { "nbl-ui@applied-ai": true });
  assert.equal("enabledPlugins" in workerSettings(base), false);
});

test("the settings file holds the permission mode, the model, the repositories to read and both hooks, by absolute path", () => {
  const settings = workerSettings({ model: "sonnet", ticketDir: "/state/tickets/NBF-1270", readDirs: Object.values(clones), hook: { node: "/usr/bin/node", bin: "/tool/src/bin.ts" } });
  assert.equal(settings.autoMemoryEnabled, false);
  assert.equal(settings.model, "sonnet", "a resumed session, which loses its flags, keeps its model");
  assert.equal("env" in settings, false, "a `CLAUDE_ENV_FILE` the host names is not replaced (HEY-430)");
  assert.match(String(settings.hooks.SessionStart[0].hooks[0].args.at(-1)), /\/worker-files\/closed-input\.sh$/, "each Bash command runs it first, and has no input (HEY-430)");
  assert.match(String(settings.hooks.SessionStart[0].hooks[1].args.at(-1)), /\/worker-files\/commands-group\.sh$/, "and moves into its run's group for bare commands (HEY-612)");
  assert.equal(settings.permissions.defaultMode, "bypassPermissions");
  assert.deepEqual(settings.permissions.additionalDirectories, ["/state/tickets/NBF-1270", "/work/nbl-ui-netbox", "/work/nbl-ui-platform-libs"]);
  assert.deepEqual(settings.hooks.Stop[0].hooks[0], { type: "command", command: "/usr/bin/node", args: ["/tool/src/bin.ts", "ticket:hook", "stop", "/state/tickets/NBF-1270"], timeout: 30 });
  assert.equal(settings.hooks.PreToolUse[0].matcher, "*");
  assert.deepEqual(settings.hooks.PreToolUse[0].hooks[0].args.slice(1, 3), ["ticket:hook", "pre-tool-use"]);
});

test("the flags end with --disallowedTools, so its list swallows no flag after it", () => {
  const flags = workerFlags({ name: "NBF-1270", model: "opus", effort: "high", addDirs: ["/a"] });
  assert.deepEqual(flags.slice(-2), ["--disallowedTools", "AskUserQuestion"]);
  assert.deepEqual(flags.slice(0, 6), ["--model", "opus", "--effort", "high", "--name", "NBF-1270"]);
  assert.equal(firstPrompt("/state/tickets/NBF-1270"), "Read /state/tickets/NBF-1270/brief.md and follow it.");
});

test("a run with a host file is given it in one --settings, before --disallowedTools; one without has none (HEY-258)", () => {
  const run = { name: "NBF-1270", model: "opus", effort: "high", addDirs: ["/a"] };
  const flags = workerFlags({ ...run, hostFile: "/home/agent/.atomaut/host.json" });
  assert.equal(flags.filter((flag) => flag === "--settings").length, 1);
  assert.deepEqual(JSON.parse(flags[flags.indexOf("--settings") + 1]), { env: { ATOMAUT_HOST: "/home/agent/.atomaut/host.json" } });
  assert.deepEqual(flags.slice(-2), ["--disallowedTools", "AskUserQuestion"]);
  assert.equal(workerFlags(run).includes("--settings"), false);
});

test("a planning run is refused git's writes, a pull request and a worktree, and keeps git's reads", async () => {
  const { PLANNING_DENY } = await import("./worker-files.ts");
  const refused = (command: string) => PLANNING_DENY.some(({ pattern }) => new RegExp(pattern).test(command));
  for (const command of ["git commit -m x", "git -C /repos/a push origin b", "git --no-pager add .", "git -c core.x=y stash", "git checkout develop", "git rebase main",
    "gh pr create --draft", "gh pr edit 3", "node /tool/src/bin.ts ticket:worktree nbl-ui-netbox"]) assert.equal(refused(command), true, command);
  for (const command of ["git grep -n add", "git log --grep commit", "git show HEAD:src/a.ts", "git -C /repos/a fetch origin", "git diff origin/develop", "git branch -a", "gh pr view 12"]) {
    assert.equal(refused(command), false, command);
  }
});

test("a run's status line keeps the allowance in its own ticket folder, both paths quoted (HEY-497)", () => {
  const settings = workerSettings({ model: "sonnet", ticketDir: "/state/it's here/T-1", readDirs: [], hook: { node: "/n", bin: "/b" } }) as StatusLineSettings;
  assert.equal(settings.statusLine.type, "command");
  assert.match(settings.statusLine.command, /^sh '[^']*\/claude-limits\/status-line\.sh' '\/state\/it'\\''s here\/T-1\/claude-limits\.json'$/);
});
