// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the cgroup and /proc files are a table in memory; nothing of this host is read
/**
 * HEY-292: what the machine's read of the runs' slice says of each scope.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { scopesOf } from "./live.ts";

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
