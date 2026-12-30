/**
 * HEY-292: what the machine's read of the runs' slice says of each scope.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { isUnitLoaded, liveScopeSeams, scopesOf } from "./live.ts";

const FILES: Record<string, string> = {
  "/sys/fs/cgroup/slice/a.scope/cgroup.procs": "10\n11\n12\n",
  "/proc/10/environ": "TOKEN=secret\0HERDR_SESSION=tickets\0HOME=/h\0",
  "/proc/10/comm": "zsh\n",
  "/proc/11/environ": "HERDR_SESSION=tickets\0",
  "/proc/11/comm": "rg\n",
  "/proc/12/comm": "codex-linux-san\n",
};

const read = (path: string): string => {
  const text = FILES[path];
  if (text === undefined) throw new Error("EACCES");
  return text;
};

test("HEY-292: a scope is read with its processes' herdr sessions and command names, and no other variable of an environment", () => {
  const listed = scopesOf("Id=a.scope\nControlGroup=/slice/a.scope\n", read);
  assert.deepEqual(listed, [{ name: "a.scope", processes: 3, sessions: ["tickets"], commands: ["zsh", "rg", "codex-linux-san"] }]);
  assert.ok(!JSON.stringify(listed).includes("secret"));
});

test("HEY-467: a failed scope is read with how it ended and no processes, and an active one with no failure", () => {
  const shown = "Id=b.scope\nControlGroup=\nActiveState=failed\nResult=oom-kill\nMemoryPeak=10\nMemoryMax=20\n\nId=a.scope\nControlGroup=/slice/a.scope\nActiveState=active\nResult=success\n";
  const [failed, active] = scopesOf(shown, (path) => (path === "/sys/fs/cgroup/cgroup.procs" ? "1\n" : read(path)));
  assert.deepEqual(failed, { name: "b.scope", processes: 0, sessions: [], commands: [], failed: { result: "oom-kill", peakBytes: 10, capBytes: 20 } });
  assert.equal(active.failed, undefined);
});

test("HEY-484: a unit is asked for its load state, and only not-found says it is not loaded", async () => {
  const asked: (readonly string[])[] = [];
  const answering = (state: string) => async (commandArguments: readonly string[]) => {
    asked.push(commandArguments);
    return `LoadState=${state}\n`;
  };
  assert.deepEqual([await isUnitLoaded("a.scope", answering("not-found")), await isUnitLoaded("b.scope", answering("loaded"))], [false, true]);
  assert.deepEqual(asked, [["show", "--property=LoadState", "a.scope"], ["show", "--property=LoadState", "b.scope"]]);
});

/** A manager that cannot be asked. */
const unreachable = async (): Promise<string> => {
  throw new Error("Failed to connect to bus");
};

test("HEY-484: a unit whose load state cannot be asked is neither loaded nor not: the call rejects", async () => {
  await assert.rejects(isUnitLoaded("a.scope", unreachable), /Failed to connect to bus/);
});

test("HEY-612: a scope's processes are those of its `agent` and `commands` groups too", () => {
  const files: Record<string, string> = { "/sys/fs/cgroup/s/a.scope/cgroup.procs": "", "/sys/fs/cgroup/s/a.scope/agent/cgroup.procs": "10\n", "/sys/fs/cgroup/s/a.scope/commands/cgroup.procs": "11\n", "/proc/10/comm": "claude\n", "/proc/11/comm": "node\n" };
  const [scope] = scopesOf("Id=a.scope\nControlGroup=/s/a.scope\n", (path) => files[path] ?? read(path + ".absent"));
  assert.deepEqual([scope.processes, scope.commands], [2, ["claude", "node"]]);
});

test("HEY-612: the machine's own group call keeps a group that is there, and makes none under a scope that is gone", async () => {
  const { makeGroup } = liveScopeSeams();
  assert.ok(makeGroup);
  const scope = temporaryDirectory("group-");
  await makeGroup(join(scope, "agent"));
  await makeGroup(join(scope, "agent"));
  assert.ok(existsSync(join(scope, "agent")));
  await assert.rejects(makeGroup(join(scope, "gone.scope", "agent")), /ENOENT/);
});
